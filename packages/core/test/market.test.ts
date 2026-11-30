import { describe, expect, it } from 'vitest';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
} from '../src/data/schemas';
import { quoteTrade, unitPrice, advanceMarkets } from '../src/market';
import { step } from '../src/step';
import type { GameData } from '../src/types';
import { createWorld } from '../src/world';
import { hashState } from '../src/util/hash';
import goods from '../../../packages/client/public/data/goods.json';
import ports from '../../../packages/client/public/data/ports.json';
import ship from '../../../packages/client/public/data/ship.json';
import wind from '../../../packages/client/public/data/wind.json';
import balance from '../../../packages/client/public/data/balance.json';

const data: GameData = {
  goods: goods.map((good) => GoodDefSchema.parse(good)),
  ports: ports.map((port) => PortDefSchema.parse(port)),
  ships: [ShipDefSchema.parse(ship)],
  wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance),
  nav: {
    cellKm: 1,
    width: 1,
    height: 1,
    originX: 0,
    originY: 0,
    bits: new Uint8Array([1]),
  },
};

describe('market prices and quotes', () => {
  it('matches the wine control values', () => {
    expect(unitPrice(data, 'athens', 'wine', 400, 'buy')).toBe(13);
    expect(unitPrice(data, 'athens', 'wine', 400, 'sell')).toBe(11);
    expect(unitPrice(data, 'istanbul', 'wine', 80, 'sell')).toBe(28);
    expect(unitPrice(data, 'istanbul', 'wine', 180, 'sell')).toBe(18);
    expect(unitPrice(data, 'istanbul', 'wine', 10, 'sell')).toBe(55);
  });

  it('keeps sale strictly below purchase at every stock through three targets', () => {
    for (const port of data.ports) {
      for (const good of data.goods) {
        const target = port.market[good.id]!.target;
        for (let stock = 0; stock <= target * 3; stock += 1) {
          expect(unitPrice(data, port.id, good.id, stock, 'sell')).toBeLessThan(
            unitPrice(data, port.id, good.id, stock, 'buy'),
          );
        }
      }
    }
  });

  it('quotes twenty sale batches and FIFO profit without mutation', () => {
    const state = createWorld(data, { seed: 5, playerName: 'Captain' });
    state.player.location = { kind: 'port', portId: 'istanbul' };
    state.ports.istanbul!.market.wine!.stock = 80;
    state.player.ship.cargo = [
      { goodId: 'wine', qty: 30, totalCost: 300, originPortId: 'athens' },
      { goodId: 'wine', qty: 70, totalCost: 770, originPortId: 'athens' },
    ];
    const before = hashState(state);
    const quote = quoteTrade(state, data, {
      portId: 'istanbul',
      goodId: 'wine',
      side: 'sell',
      qty: 100,
    });
    expect(quote).toMatchObject({
      ok: true,
      total: 2245,
      avgUnitPrice: 22.45,
      stockAfter: 180,
      holdAfter: 10,
      profit: 1175,
    });
    expect(quote.batches).toHaveLength(20);
    expect(quote.batches[0]).toEqual({ qty: 5, unitPrice: 28 });
    expect(quote.batches[19]).toEqual({ qty: 5, unitPrice: 19 });
    expect(hashState(state)).toBe(before);
    expect(
      quoteTrade(state, data, {
        portId: 'istanbul',
        goodId: 'wine',
        side: 'sell',
        qty: 35,
      }).profit,
    ).toBe(
      quoteTrade(state, data, {
        portId: 'istanbul',
        goodId: 'wine',
        side: 'sell',
        qty: 35,
      }).total - 355,
    );
  });

  it('uses batches for buying and rejects unavailable trades', () => {
    const state = createWorld(data, { seed: 5, playerName: 'Captain' });
    state.ports.athens!.market.wine!.stock = 400;
    expect(
      quoteTrade(state, data, {
        portId: 'athens',
        goodId: 'wine',
        side: 'buy',
        qty: 7,
      }),
    ).toMatchObject({
      ok: true,
      batches: [
        { qty: 5, unitPrice: 13 },
        { qty: 2, unitPrice: 13 },
      ],
      total: 91,
      stockAfter: 393,
      holdAfter: 17,
    });
    expect(
      quoteTrade(state, data, {
        portId: 'athens',
        goodId: 'grain',
        side: 'buy',
        qty: 1,
      }).reason,
    ).toBe('good_not_sold_here');
    expect(
      quoteTrade(state, data, {
        portId: 'athens',
        goodId: 'wine',
        side: 'buy',
        qty: 401,
      }).reason,
    ).toBe('not_enough_stock');
    expect(
      quoteTrade(state, data, {
        portId: 'athens',
        goodId: 'wine',
        side: 'sell',
        qty: 1,
      }).reason,
    ).toBe('not_enough_cargo');
    expect(
      quoteTrade(state, data, {
        portId: 'athens',
        goodId: 'wine',
        side: 'buy',
        qty: 0,
      }).reason,
    ).toBe('invalid_qty');
    expect(
      quoteTrade(state, data, {
        portId: 'athens',
        goodId: 'wine',
        side: 'buy',
        qty: 51,
      }).reason,
    ).toBe('hold_full');
    state.player.silver = 0;
    expect(
      quoteTrade(state, data, {
        portId: 'athens',
        goodId: 'wine',
        side: 'buy',
        qty: 1,
      }).reason,
    ).toBe('not_enough_silver');
  });
});

describe('daily markets', () => {
  it('restocks toward the target within sixty days without noise', () => {
    const quietData = structuredClone(data);
    quietData.balance.noise.chance = 0;
    quietData.balance.noise.shockChance = 0;
    const state = createWorld(quietData, { seed: 8, playerName: 'Captain' });
    for (const port of quietData.ports) {
      for (const good of quietData.goods) {
        const market = state.ports[port.id]!.market[good.id]!;
        market.stock = port.market[good.id]!.target * 3;
      }
    }
    for (let day = 0; day < 60; day += 1) advanceMarkets(state, quietData);
    for (const port of quietData.ports) {
      for (const good of quietData.goods) {
        const market = state.ports[port.id]!.market[good.id]!;
        expect(market.stock).toBe(market.target);
        expect(market.history).toHaveLength(7);
        expect(market.history[6]).toBe(
          unitPrice(quietData, port.id, good.id, market.stock, 'sell'),
        );
      }
    }
  });

  it('updates at midnight and repeats noise for the same seed', () => {
    const first = createWorld(data, { seed: 42, playerName: 'Captain' });
    const second = createWorld(data, { seed: 42, playerName: 'Captain' });
    for (let tick = 201; tick < 600; tick += 1) step(first, [], data);
    expect(first.ports.athens!.market.wine!.history).toEqual([]);
    step(first, [], data);
    for (let tick = 201; tick <= 600; tick += 1) step(second, [], data);
    expect(first.ports).toEqual(second.ports);
    expect(first.rng.market).toEqual(second.rng.market);
    expect(first.ports.athens!.market.wine!.history).toHaveLength(1);
    const other = createWorld(data, { seed: 43, playerName: 'Captain' });
    for (let tick = 201; tick <= 600; tick += 1) step(other, [], data);
    expect(first.ports).not.toEqual(other.ports);
  });
});
