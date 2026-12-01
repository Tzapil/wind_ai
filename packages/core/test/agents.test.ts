import { describe, expect, it } from 'vitest';
import { BalanceSchema, GoodDefSchema, PopulationDefSchema, PortDefSchema, ShipDefSchema, WindDefSchema } from '../src/data/schemas.js';
import { createWorld } from '../src/world.js';
import { step } from '../src/step.js';
import { deserialize, serialize } from '../src/save.js';
import { hashState } from '../src/util/hash.js';
import { TICKS_PER_DAY } from '../src/time.js';
import { parseNavGrid } from '../src/nav/navgrid.js';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { unitPrice } from '../src/market.js';
import { advanceFarAgents, decayTraffic, reconcileAgentLod } from '../src/agents.js';
import { realDistance } from '../src/util/geo.js';
import { findRoute } from '../src/nav/pathfinding.js';
import type { GameData } from '../src/types.js';
import goods from '../../client/public/data/goods.json';
import ports from '../../client/public/data/ports.json';
import ships from '../../client/public/data/ships.json';
import wind from '../../client/public/data/wind.json';
import balance from '../../client/public/data/balance.json';
import population from '../../../data/population.json';

const data: GameData = {
  goods: goods.map((value) => GoodDefSchema.parse(value)),
  ports: ports.map((value) => PortDefSchema.parse(value)),
  ships: ships.map((value) => ShipDefSchema.parse(value)),
  wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance),
  population: PopulationDefSchema.parse(population),
  nav: { cellKm: 1, width: 1, height: 1, originX: 0, originY: 0, bits: new Uint8Array([1]) },
};

describe('A-07 trader population foundation', () => {
  it('creates six far traders per port with stable linked identities and names from parts', () => {
    const state = createWorld(data, { seed: 7, playerName: 'Captain' });
    expect(Object.keys(state.agents)).toHaveLength(78);
    expect(Object.keys(state.captains)).toHaveLength(79);
    for (const port of data.ports) {
      const residents = Object.values(state.agents).filter((agent) => agent.homePortId === port.id);
      expect(residents).toHaveLength(6);
      for (const agent of residents) {
        expect(agent.lod).toBe('far');
        expect(agent.far).toEqual({ path: [], seg: 0, segProgressKm: 0, avgSpeedKn: 0 });
        expect(state.captains[agent.captainId]?.shipId).toBe(agent.shipId);
        expect(state.ships[agent.shipId]?.ownerId).toBe(agent.captainId);
        expect(state.captains[agent.captainId]?.name).toMatch(/^\S+ \S+$/);
      }
    }
  });

  it('restores a missing trader at the next day boundary and serializes the agent stream', () => {
    const state = createWorld(data, { seed: 7, playerName: 'Captain' });
    const agent = Object.values(state.agents).find((entry) => entry.homePortId === 'venice')!;
    delete state.agents[agent.id];
    delete state.captains[agent.captainId];
    delete state.ships[agent.shipId];
    state.tick = TICKS_PER_DAY - 1;
    step(state, [], data);
    expect(Object.values(state.agents).filter((entry) => entry.homePortId === 'venice')).toHaveLength(6);
    expect(state.nextId).toBe(81);
    expect(hashState(deserialize(serialize(state), data))).toBe(hashState(state));
    const another = createWorld(data, { seed: 7, playerName: 'Captain' });
    const repeated = createWorld(data, { seed: 7, playerName: 'Captain' });
    expect(Object.values(another.agents).map((entry) => another.captains[entry.captainId]!.name))
      .toEqual(Object.values(repeated.agents).map((entry) => repeated.captains[entry.captainId]!.name));
    for (let tick = 0; tick < TICKS_PER_DAY; tick += 1) {
      step(another, [], data);
      step(repeated, [], data);
    }
    expect(hashState(another)).toBe(hashState(repeated));
  });

  it('migrates a v8 world with an independent agent stream', () => {
    const current = serialize(createWorld({ ...data, population: { ...data.population!, traderPerPort: 0 } }, { seed: 5, playerName: 'Captain' }));
    const old = structuredClone(current) as typeof current & { state: Record<string, unknown> };
    old.schemaVersion = 8;
    old.state.schemaVersion = 8;
    delete old.state.agents;
    delete old.state.traffic;
    delete (old.state.rng as { agents?: unknown }).agents;
    const loaded = deserialize(old, data);
    expect(loaded.schemaVersion).toBe(11);
    expect(loaded.agents).toEqual({});
    expect(loaded.rng.agents).toHaveLength(4);
    expect(old.state.agents).toBeUndefined();
  });

  it('migrates v9 traffic without changing the saved world', () => {
    const original = serialize(createWorld(data, { seed: 9, playerName: 'Captain' }));
    const old = structuredClone(original) as typeof original & { state: Record<string, unknown> };
    old.schemaVersion = 9;
    old.state.schemaVersion = 9;
    delete old.state.traffic;
    for (const agent of Object.values(old.state.agents as Record<string, Record<string, unknown>>))
      delete agent.lastLodTick;
    const loaded = deserialize(old, data);
    expect(loaded.schemaVersion).toBe(11);
    expect(loaded.traffic).toEqual({});
    expect(old.state.traffic).toBeUndefined();
  });
});

describe('A-07 far trader voyages', () => {
  it('replays real routes identically through a mid-voyage save', () => {
    const nav = parseNavGrid(new Uint8Array(readFileSync(
      new URL('../../client/public/data/navgrid.bin', import.meta.url))));
    const liveData = { ...data, nav };
    const direct = createWorld(liveData, { seed: 12, playerName: 'Captain' });
    for (let tick = 0; tick < TICKS_PER_DAY * 3; tick += 1)
      step(direct, [], liveData);
    let restored = createWorld(liveData, { seed: 12, playerName: 'Captain' });
    for (let tick = 0; tick < TICKS_PER_DAY; tick += 1)
      step(restored, [], liveData);
    restored = deserialize(serialize(restored), liveData);
    for (let tick = TICKS_PER_DAY; tick < TICKS_PER_DAY * 3; tick += 1)
      step(restored, [], liveData);
    expect(hashState(restored)).toBe(hashState(direct));
  }, 120_000);

  it('moves each trader once per hour at the expected speed and records 50 km cells', () => {
    const state = createWorld(data, { seed: 7, playerName: 'Captain' });
    const agent = Object.values(state.agents)[0]!;
    const captain = state.captains[agent.captainId]!;
    const ship = state.ships[agent.shipId]!;
    const start = { x: ship.x, y: ship.y };
    const end = { x: start.x + 100, y: start.y };
    agent.plan = { kind: 'trade', destinationPortId: 'genoa' };
    agent.far = { path: [start, end], seg: 0, segProgressKm: 0, avgSpeedKn: 0 };
    captain.location = { kind: 'sea' };
    ship.anchored = false;
    state.agents = { [agent.id]: agent };
    state.tick = Number(agent.id.slice(6)) % 25 + 1;
    advanceFarAgents(state, data);
    expect(ship.x).toBe(start.x);
    let hours = 0;
    let expected = 0;
    while (captain.location.kind === 'sea' && hours < 100) {
      state.tick = (hours + 1) * 25 + Number(agent.id.slice(6)) % 25;
      advanceFarAgents(state, data);
      hours += 1;
      if (hours === 1) expected = 100 / (agent.far.avgSpeedKn * 1.852);
    }
    expect(hours).toBeGreaterThanOrEqual(expected * 0.9);
    expect(hours).toBeLessThanOrEqual(expected * 1.1 + 1);
    expect(Object.values(state.traffic).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    const before = { ...state.traffic };
    decayTraffic(state);
    for (const [cell, count] of Object.entries(before))
      expect(state.traffic[cell]).toBeCloseTo(count * 0.9);
  });

  it('sails and trades over thirty days with the real navigation grid', () => {
    const nav = parseNavGrid(new Uint8Array(readFileSync(
      new URL('../../client/public/data/navgrid.bin', import.meta.url))));
    const liveData = { ...data, nav };
    const state = createWorld(liveData, { seed: 7, playerName: 'Captain' });
    const start = structuredClone(state.ports);
    for (let tick = 0; tick < TICKS_PER_DAY * 30; tick += 1)
      step(state, [], liveData);
    const trades = Object.values(state.agents).reduce((total, agent) =>
      total + state.captains[agent.captainId]!.stats.tradesCount, 0);
    expect(Object.keys(state.agents)).toHaveLength(78);
    expect(trades).toBeGreaterThan(200);
    const routes = new Map<string, number>();
    for (const agent of Object.values(state.agents))
      for (const voyage of state.captains[agent.captainId]!.stats.voyages) {
        if (!voyage.toPortId || !voyage.tradeGoodId) continue;
        const key = `${voyage.fromPortId}:${voyage.toPortId}:${voyage.tradeGoodId}`;
        routes.set(key, (routes.get(key) ?? 0) + 1);
      }
    const popular = [...routes].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const spreads = popular.map(([route, count]) => {
      const [from, to, goodId] = route.split(':') as [string, string, string];
      const good = liveData.goods.find((entry) => entry.id === goodId)!;
      const gap = (portsState: typeof state.ports) =>
        unitPrice(liveData, to, good.id, portsState[to]!.market[good.id]!.stock, 'sell') -
        unitPrice(liveData, from, good.id, portsState[from]!.market[good.id]!.stock, 'buy');
      return { route, count, goodId: good.id, initial: gap(start), final: gap(state.ports), base: good.basePrice };
    });
    expect(spreads).toHaveLength(5);
    for (const spread of spreads)
      expect(spread.final, spread.route).toBeGreaterThanOrEqual(
        Math.max(spread.initial * 0.5, spread.base * 0.15));
  }, 120_000);

  it('keeps the far fleet under half a millisecond per tick at 350 agents', () => {
    const state = createWorld(data, { seed: 7, playerName: 'Captain' });
    const template = Object.values(state.agents)[0]!;
    const captain = state.captains[template.captainId]!;
    const ship = state.ships[template.shipId]!;
    state.agents = {};
    for (let number = 2; number < 352; number += 1) {
      const id = `agent_${number}`;
      const captainId = `cap_${number}`;
      const shipId = `ship_${number}`;
      state.agents[id] = { ...structuredClone(template), id, captainId, shipId,
        plan: { kind: 'trade', destinationPortId: 'genoa' },
        far: { path: [{ x: ship.x, y: ship.y }, { x: ship.x + 100_000, y: ship.y }],
          seg: 0, segProgressKm: 0, avgSpeedKn: 0 } };
      state.captains[captainId] = { ...structuredClone(captain), id: captainId,
        shipId, location: { kind: 'sea' } };
      state.ships[shipId] = { ...structuredClone(ship), id: shipId,
        ownerId: captainId, anchored: false };
    }
    const ticks = 2_500;
    for (let tick = 0; tick < 250; tick += 1) {
      state.tick += 1;
      advanceFarAgents(state, data);
    }
    const started = performance.now();
    for (let tick = 0; tick < ticks; tick += 1) {
      state.tick += 1;
      advanceFarAgents(state, data);
    }
    const average = (performance.now() - started) / ticks;
    expect(average).toBeLessThanOrEqual(0.5);
  }, 120_000);
});

describe('A-08 near trader navigation', () => {
  it('moves a promoted trader with the same tick navigation as the player', () => {
    const nav = parseNavGrid(new Uint8Array(readFileSync(
      new URL('../../client/public/data/navgrid.bin', import.meta.url))));
    const liveData = { ...data, nav };
    const state = createWorld(liveData, { seed: 7, playerName: 'Captain' });
    const agent = Object.values(state.agents).find((entry) => entry.homePortId === 'athens')!;
    const ship = state.ships[agent.shipId]!;
    const destination = liveData.ports.find((port) => port.id === 'istanbul')!;
    const route = findRoute(nav, ship, destination.anchorage)!;
    agent.plan = { kind: 'trade', destinationPortId: destination.id };
    agent.far = { path: [{ x: ship.x, y: ship.y }, ...route.waypoints],
      seg: 0, segProgressKm: 0, avgSpeedKn: 4 };
    state.agents = { [agent.id]: agent };
    state.captains = { [state.playerCaptainId]: state.captains[state.playerCaptainId]!,
      [agent.captainId]: state.captains[agent.captainId]! };
    state.ships = { [state.captains[state.playerCaptainId]!.shipId!]:
      state.ships[state.captains[state.playerCaptainId]!.shipId!]!,
    [agent.shipId]: ship };
    state.captains[agent.captainId]!.location = { kind: 'sea' };
    ship.anchored = false;
    ship.sails = 2;
    const before = { x: ship.x, y: ship.y };
    for (let tick = 0; tick < 20; tick += 1) step(state, [], liveData);
    expect(agent.lod).toBe('near');
    expect(realDistance(before, ship)).toBeGreaterThan(0.5);
    expect(ship.nav.x).toBe(ship.x);
  });

  it('preserves the exact ship position on both transitions and retains the remaining route', () => {
    const state = createWorld(data, { seed: 7, playerName: 'Captain' });
    const agent = Object.values(state.agents).find((entry) => entry.homePortId === 'athens')!;
    const ship = state.ships[agent.shipId]!;
    const player = state.ships[state.captains[state.playerCaptainId]!.shipId!]!;
    const start = { x: ship.x, y: ship.y };
    const end = { x: start.x + 100, y: start.y };
    agent.plan = { kind: 'trade', destinationPortId: 'genoa' };
    agent.far = { path: [start, end], seg: 0, segProgressKm: 0, avgSpeedKn: 4 };
    state.captains[agent.captainId]!.location = { kind: 'sea' };
    ship.x += 20;
    agent.far.segProgressKm = realDistance(start, ship);
    const before = { x: ship.x, y: ship.y };
    reconcileAgentLod(state, data);
    expect(agent.lod).toBe('near');
    expect(realDistance(before, ship)).toBeLessThan(1);
    expect(ship.route).toEqual([end]);
    player.x += 1000;
    state.tick += 100;
    reconcileAgentLod(state, data);
    expect(agent.lod).toBe('far');
    expect(realDistance(before, ship)).toBeLessThan(1);
    expect(agent.far?.path[0]).toEqual(before);
    expect(agent.far?.path[1]).toEqual(end);
  });

  it('does not switch the same trader twice within 100 ticks', () => {
    const state = createWorld(data, { seed: 7, playerName: 'Captain' });
    const agent = Object.values(state.agents).find((entry) => entry.homePortId === 'athens')!;
    const player = state.ships[state.captains[state.playerCaptainId]!.shipId!]!;
    reconcileAgentLod(state, data);
    expect(agent.lod).toBe('near');
    const firstTick = agent.lastLodTick;
    player.x += 1000;
    for (let tick = 1; tick < 100; tick += 1) {
      state.tick = firstTick + tick;
      reconcileAgentLod(state, data);
      expect(agent.lod).toBe('near');
    }
    state.tick = firstTick + 100;
    reconcileAgentLod(state, data);
    expect(agent.lod).toBe('far');
  });

  it('migrates a version 10 save with existing traders', () => {
    const original = serialize(createWorld(data, { seed: 9, playerName: 'Captain' }));
    const old = structuredClone(original) as typeof original & { state: Record<string, unknown> };
    old.schemaVersion = 10;
    old.state.schemaVersion = 10;
    for (const agent of Object.values(old.state.agents as Record<string, Record<string, unknown>>))
      delete agent.lastLodTick;
    const loaded = deserialize(old, data);
    expect(loaded.schemaVersion).toBe(11);
    expect(Object.values(loaded.agents).every((agent) => agent.lastLodTick === 0)).toBe(true);
    expect(old.state.agents).not.toEqual(loaded.agents);
  });
});
