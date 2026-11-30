import { describe, expect, it } from 'vitest';
import balance from '../../client/public/data/balance.json';
import goods from '../../client/public/data/goods.json';
import ports from '../../client/public/data/ports.json';
import shipDef from '../../client/public/data/ship.json';
import wind from '../../client/public/data/wind.json';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
} from '../src/data/schemas.js';
import {
  upgradeWorldState,
  type PreviousWorldState,
} from '../src/migration.js';
import { targetSpeed } from '../src/movement.js';
import { provisionDays } from '../src/provisions.js';
import { step } from '../src/step.js';
import type { GameData, WorldState } from '../src/types.js';
import { createWorld } from '../src/world.js';

const data: GameData = {
  goods: goods.map((item) => GoodDefSchema.parse(item)),
  ports: ports.map((item) => PortDefSchema.parse(item)),
  ships: [ShipDefSchema.parse(shipDef)],
  wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance),
  nav: {
    cellKm: 1,
    width: 1000,
    height: 1000,
    originX: 2400,
    originY: -5200,
    bits: new Uint8Array(125000).fill(255),
  },
};

function world(): WorldState {
  return createWorld(data, { seed: 26, playerName: 'Captain' });
}

function atSea(sails: 0 | 2, provisions = 2, crew = 10): WorldState {
  const state = world();
  state.tick = 0;
  state.player.location = { kind: 'sea' };
  const ship = state.player.ship;
  ship.anchored = false;
  ship.sails = sails;
  ship.crew = crew;
  ship.provisions = provisions;
  return state;
}

function run(state: WorldState, ticks: number): ReturnType<typeof step> {
  const events: ReturnType<typeof step> = [];
  for (let i = 0; i < ticks; i += 1) events.push(...step(state, [], data));
  return events;
}

describe('provisions and crew', () => {
  it('consumes one provision in 600 full-sail ticks and 1200 furled-sail ticks', () => {
    const full = atSea(2);
    run(full, 599);
    expect(full.player.ship.provisions).toBe(2);
    run(full, 1);
    expect(full.player.ship.provisions).toBe(1);
    expect(full.player.ship.provisionAcc).toBe(0);

    const furled = atSea(0);
    run(furled, 1199);
    expect(furled.player.ship.provisions).toBe(2);
    run(furled, 1);
    expect(furled.player.ship.provisions).toBe(1);
    expect(furled.player.ship.provisionAcc).toBe(0);
  });

  it('does not consume food in port and reports full-sail provision days', () => {
    const state = world();
    expect(provisionDays(state, data)).toBe(12);
    run(state, 1800);
    expect(state.player.ship.provisions).toBe(10);
    expect(state.player.ship.provisionAcc).toBe(0);
    expect(provisionDays(state, data)).toBe(12);
  });

  it('emits exhaustion once and applies daily starvation and half speed', () => {
    const state = atSea(2, 0);
    const ship = state.player.ship;
    const def = data.ships[0]!;
    ship.heading = 180;
    const hungrySpeed = targetSpeed(ship, def, data.balance, 0);
    ship.provisions = 1;
    expect(targetSpeed(ship, def, data.balance, 0)).toBeCloseTo(
      hungrySpeed * 2,
    );
    ship.provisions = 0;
    const events = run(state, 1800);
    expect(
      events.filter((event) => event.type === 'ProvisionsExhausted'),
    ).toHaveLength(1);
    expect(ship.starvingDays).toBe(3);
    expect(ship.morale).toBe(70);
    expect(ship.provisions).toBe(0);
    expect(ship.provisionsExhausted).toBe(true);
  });

  it('reports a new exhaustion after restocking', () => {
    const state = atSea(0, 0);
    const ship = state.player.ship;
    ship.provisionAcc = data.balance.provisionsPerTickUnit - ship.crew;
    expect(step(state, [], data)).toContainEqual({
      type: 'ProvisionsExhausted',
    });
    state.player.location = { kind: 'port', portId: 'athens' };
    expect(
      step(state, [{ type: 'BuyProvisions', qty: 1 }], data),
    ).toContainEqual(
      expect.objectContaining({ type: 'ProvisionsBought', qty: 1 }),
    );
    expect(ship.provisionsExhausted).toBe(false);
    state.player.location = { kind: 'sea' };
    ship.provisionAcc = data.balance.provisionsPerTickUnit - ship.crew;
    expect(step(state, [], data)).not.toContainEqual({
      type: 'ProvisionsExhausted',
    });
    ship.provisionAcc = data.balance.provisionsPerTickUnit - ship.crew;
    expect(step(state, [], data)).toContainEqual({
      type: 'ProvisionsExhausted',
    });
  });

  it('deserts on arrival, restores morale, and leaves at least one sailor', () => {
    const state = atSea(0, 0, 12);
    const ship = state.player.ship;
    run(state, 1800);
    expect(ship.starvingDays).toBe(3);
    expect(ship.morale).toBe(70);
    ship.routePortId = 'athens';
    const events = step(state, [], data);
    expect(events).toContainEqual({ type: 'CrewDeserted', count: 1 });
    expect(events).toContainEqual({ type: 'PortEntered', portId: 'athens' });
    expect(ship.crew).toBe(11);
    expect(ship.starvingDays).toBe(0);
    expect(ship.morale).toBe(100);

    const lone = atSea(0, 0, 1);
    lone.player.ship.starvingDays = 3;
    lone.player.ship.routePortId = 'athens';
    expect(step(lone, [], data)).not.toContainEqual({
      type: 'CrewDeserted',
      count: 1,
    });
    expect(lone.player.ship.crew).toBe(1);
    expect(lone.player.ship.starvingDays).toBe(0);
  });

  it('rejects invalid port transactions without changing silver, crew, or food', () => {
    const state = world();
    const before = structuredClone(state.player);
    const commands = [
      { type: 'HireCrew', count: 5 },
      { type: 'HireCrew', count: 4 },
      { type: 'DismissCrew', count: 8 },
      { type: 'BuyProvisions', qty: 51 },
      { type: 'SellProvisions', qty: 11 },
      { type: 'BuyProvisions', qty: 0 },
    ] as const;
    const lowFunds = {
      ...data,
      ports: data.ports.map((port) => ({ ...port, crewHirePrice: 1000 })),
    };
    expect(step(state, commands, lowFunds)).toEqual([
      { type: 'CommandRejected', command: 'HireCrew', reason: 'crew_limit' },
      {
        type: 'CommandRejected',
        command: 'HireCrew',
        reason: 'not_enough_silver',
      },
      {
        type: 'CommandRejected',
        command: 'DismissCrew',
        reason: 'crew_below_one',
      },
      {
        type: 'CommandRejected',
        command: 'BuyProvisions',
        reason: 'hold_full',
      },
      {
        type: 'CommandRejected',
        command: 'SellProvisions',
        reason: 'not_enough_cargo',
      },
      {
        type: 'CommandRejected',
        command: 'BuyProvisions',
        reason: 'invalid_qty',
      },
    ]);
    expect(state.player).toEqual(before);

    const sea = atSea(0);
    expect(step(sea, [{ type: 'HireCrew', count: 1 }], data)).toContainEqual({
      type: 'CommandRejected',
      command: 'HireCrew',
      reason: 'not_in_port',
    });
  });

  it('buys, sells, hires, and dismisses at port prices in command order', () => {
    const state = world();
    const port = data.ports.find((item) => item.id === 'athens')!;
    const events = step(
      state,
      [
        { type: 'HireCrew', count: 2 },
        { type: 'DismissCrew', count: 1 },
        { type: 'BuyProvisions', qty: 2 },
        { type: 'SellProvisions', qty: 1 },
      ],
      data,
    );
    expect(events).toEqual([
      { type: 'CrewHired', count: 2, cost: 2 * port.crewHirePrice },
      { type: 'CrewDismissed', count: 1 },
      { type: 'ProvisionsBought', qty: 2, cost: 2 * port.provisionPrice },
      {
        type: 'ProvisionsSold',
        qty: 1,
        revenue: Math.floor(port.provisionPrice / 2),
      },
    ]);
    expect(state.player.ship.crew).toBe(9);
    expect(state.player.ship.provisions).toBe(11);
    expect(state.player.silver).toBe(
      1000 -
        2 * port.crewHirePrice -
        port.provisionPrice * 2 +
        Math.floor(port.provisionPrice / 2),
    );
  });

  it('upgrades version 2 saves with an unspent exhaustion flag', () => {
    const state = world();
    const { provisionsExhausted: _flag, ...ship } = state.player.ship;
    expect(_flag).toBe(false);
    const previous: PreviousWorldState = {
      ...state,
      schemaVersion: 2,
      player: { ...state.player, ship },
    };
    const upgraded = upgradeWorldState(previous);
    expect(upgraded.schemaVersion).toBe(4);
    expect(upgraded.player.ship.provisionsExhausted).toBe(false);
    expect('provisionsExhausted' in previous.player.ship).toBe(false);
  });
});
