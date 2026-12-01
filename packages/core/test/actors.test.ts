import { describe, expect, it } from 'vitest';
import {
  BalanceSchema, GoodDefSchema, PortDefSchema, ShipDefSchema, WindDefSchema,
} from '../src/data/schemas.js';
import { createWorld } from '../src/world.js';
import { advanceShip } from '../src/movement.js';
import { applyTrade } from '../src/trading.js';
import { quoteTrade } from '../src/market.js';
import { step } from '../src/step.js';
import { deserialize, serialize } from '../src/save.js';
import type { GameData } from '../src/types.js';
import goods from '../../client/public/data/goods.json';
import ports from '../../client/public/data/ports.json';
import ship from '../../client/public/data/ship.json';
import wind from '../../client/public/data/wind.json';
import balance from '../../client/public/data/balance.json';

const data: GameData = {
  goods: goods.map((value) => GoodDefSchema.parse(value)),
  ports: ports.map((value) => PortDefSchema.parse(value)),
  ships: [ShipDefSchema.parse(ship)],
  wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance),
  nav: { cellKm: 1, width: 1, height: 1, originX: 0, originY: 0, bits: new Uint8Array([1]) },
};

describe('captains and ships', () => {
  it('migrates v3 to stable player actor IDs without changing the source', () => {
    const world = createWorld(data, { seed: 7, playerName: 'Captain' });
    const save = serialize(world);
    const legacy = structuredClone(save.state) as Record<string, unknown>;
    delete legacy.captains;
    delete legacy.ships;
    delete legacy.playerCaptainId;
    delete legacy.nextId;
    delete legacy.agents;
    delete legacy.traffic;
    delete (legacy.rng as { agents?: unknown }).agents;
    const oldSave = { ...save, schemaVersion: 3, state: { ...legacy, schemaVersion: 3 } };
    const loaded = deserialize(oldSave, data);
    expect(loaded.playerCaptainId).toBe('cap_1');
    expect(loaded.captains.cap_1?.shipId).toBe('ship_1');
    expect(loaded.ships.ship_1?.ownerId).toBe('cap_1');
    expect(loaded.ships.ship_1?.nav.x).toBe(world.player.ship.x);
    expect(loaded.nextId).toBe(2);
    expect(oldSave.state).not.toHaveProperty('captains');
  });

  it('addresses another captain by ship ID for navigation, trade, and provisions', () => {
    const state = createWorld(data, { seed: 11, playerName: 'Captain' });
    state.captains.cap_2 = {
      ...structuredClone(state.captains.cap_1!),
      id: 'cap_2', kind: 'generic', shipId: 'ship_2', silver: 1000,
      notes: {}, stats: { voyages: [], totalProfit: 0, tradesCount: 0 },
      location: { kind: 'sea' },
    };
    state.ships.ship_2 = {
      ...structuredClone(state.ships.ship_1!), id: 'ship_2', ownerId: 'cap_2',
      provisions: 2, provisionAcc: 0,
    };
    state.nextId = 3;
    const playerSilver = state.player.silver;
    const playerProvisions = state.player.ship.provisions;
    const entry = advanceShip(state, data, 'ship_2');
    expect(entry).toEqual([]);
    state.ships.ship_2.routePortId = 'athens';
    expect(advanceShip(state, data, 'ship_2')).toContainEqual({ type: 'PortEntered', portId: 'athens' });
    expect(state.captains.cap_2.location).toEqual({ kind: 'port', portId: 'athens' });
    expect(state.player.location).toEqual({ kind: 'port', portId: 'athens' });

    const request = { portId: 'athens', goodId: 'wine', side: 'buy' as const, qty: 1 };
    expect(quoteTrade(state, data, request, 'ship_2').ok).toBe(true);
    expect(applyTrade(state, { type: 'BuyGoods', goodId: 'wine', qty: 1 }, data, 'ship_2'))
      .toContainEqual(expect.objectContaining({ type: 'TradeExecuted', side: 'buy' }));
    expect(state.captains.cap_2.silver).toBeLessThan(1000);
    expect(state.player.silver).toBe(playerSilver);

    state.captains.cap_2.location = { kind: 'sea' };
    state.ships.ship_2.provisionAcc = data.balance.provisionsPerTickUnit - state.ships.ship_2.crew;
    step(state, [], data);
    expect(state.ships.ship_2.provisions).toBe(1);
    expect(state.player.ship.provisions).toBe(playerProvisions);
    expect(deserialize(serialize(state), data).ships.ship_2.ownerId).toBe('cap_2');
  });
});
