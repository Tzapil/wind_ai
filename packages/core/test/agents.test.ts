import { describe, expect, it } from 'vitest';
import { BalanceSchema, GoodDefSchema, PopulationDefSchema, PortDefSchema, ShipDefSchema, WindDefSchema } from '../src/data/schemas.js';
import { createWorld } from '../src/world.js';
import { step } from '../src/step.js';
import { deserialize, serialize } from '../src/save.js';
import { hashState } from '../src/util/hash.js';
import { TICKS_PER_DAY } from '../src/time.js';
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
    delete (old.state.rng as { agents?: unknown }).agents;
    const loaded = deserialize(old, data);
    expect(loaded.schemaVersion).toBe(9);
    expect(loaded.agents).toEqual({});
    expect(loaded.rng.agents).toHaveLength(4);
    expect(old.state.agents).toBeUndefined();
  });
});
