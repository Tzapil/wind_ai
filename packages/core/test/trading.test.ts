import { describe, expect, it } from 'vitest';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
} from '../src/data/schemas';
import { quoteTrade } from '../src/market';
import { step } from '../src/step';
import type { Command, GameData, WorldState } from '../src/types';
import { createWorld } from '../src/world';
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

function tradeEvents(state: WorldState, command: Command) {
  return step(state, [command], data).filter((event) =>
    ['TradeExecuted', 'TradeProfit', 'GoalReached', 'CommandRejected'].includes(
      event.type,
    ),
  );
}

describe('trade execution', () => {
  it('buys forty wine in Athens and sells it in Istanbul for the manual profit', () => {
    const state = createWorld(data, { seed: 1, playerName: 'Captain' });
    state.ports.athens!.market.wine!.stock = 400;
    state.ports.istanbul!.market.wine!.stock = 80;
    const buy = tradeEvents(state, {
      type: 'BuyGoods',
      goodId: 'wine',
      qty: 40,
    });
    // Neutral-port duty is 10%; eight batches total 540 silver.
    expect(buy).toEqual([
      {
        type: 'TradeExecuted',
        portId: 'athens',
        goodId: 'wine',
        side: 'buy',
        qty: 40,
        total: 540,
      },
    ]);
    expect(state.player.ship.cargo).toEqual([
      {
        goodId: 'wine',
        qty: 40,
        originPortId: 'athens',
        totalCost: 540,
      },
    ]);
    state.player.location = { kind: 'port', portId: 'istanbul' };
    const sell = tradeEvents(state, {
      type: 'SellGoods',
      goodId: 'wine',
      qty: 40,
    });
    // Eight batches: 28 + 27 + 26 + 25 + 25 + 24 + 24 + 23 = 202.
    expect(sell).toEqual([
      {
        type: 'TradeExecuted',
        portId: 'istanbul',
        goodId: 'wine',
        side: 'sell',
        qty: 40,
        total: 1010,
      },
      {
        type: 'TradeProfit',
        portId: 'istanbul',
        goodId: 'wine',
        qty: 40,
        profit: 470,
        originPortId: 'athens',
        tags: ['trade'],
      },
    ]);
    expect(state.player.silver).toBe(1470);
    expect(state.player.ship.cargo).toEqual([]);
  });

  it('merges purchases from the same origin and sells distinct origins by FIFO', () => {
    const state = createWorld(data, { seed: 2, playerName: 'Captain' });
    state.ports.athens!.market.wine!.stock = 400;
    tradeEvents(state, { type: 'BuyGoods', goodId: 'wine', qty: 5 });
    tradeEvents(state, { type: 'BuyGoods', goodId: 'wine', qty: 5 });
    expect(state.player.ship.cargo).toEqual([
      {
        goodId: 'wine',
        qty: 10,
        originPortId: 'athens',
        totalCost: 130,
      },
    ]);
    state.player.location = { kind: 'port', portId: 'venice' };
    state.player.ship.cargo.push({
      goodId: 'wine',
      qty: 10,
      originPortId: 'venice',
      totalCost: 100,
    });
    state.ports.istanbul!.market.wine!.stock = 80;
    state.player.location = { kind: 'port', portId: 'istanbul' };
    const quote = quoteTrade(state, data, {
      portId: 'istanbul',
      goodId: 'wine',
      side: 'sell',
      qty: 15,
    });
    expect(quote.profit).toBe(405 - 180);
    expect(
      tradeEvents(state, { type: 'SellGoods', goodId: 'wine', qty: 15 }),
    ).toEqual([
      {
        type: 'TradeExecuted',
        portId: 'istanbul',
        goodId: 'wine',
        side: 'sell',
        qty: 15,
        total: 405,
      },
      {
        type: 'TradeProfit',
        portId: 'istanbul',
        goodId: 'wine',
        qty: 10,
        profit: 145,
        originPortId: 'athens',
        tags: ['trade'],
      },
      {
        type: 'TradeProfit',
        portId: 'istanbul',
        goodId: 'wine',
        qty: 5,
        profit: 130 - 50,
        originPortId: 'venice',
        tags: ['trade'],
      },
    ]);
    expect(state.player.ship.cargo).toEqual([
      {
        goodId: 'wine',
        qty: 5,
        originPortId: 'venice',
        totalCost: 50,
      },
    ]);
  });

  it('omits TradeProfit for local goods and emits the savings goal only once', () => {
    const state = createWorld(data, { seed: 3, playerName: 'Captain' });
    state.player.silver = data.balance.goalSilver - 1;
    state.player.ship.cargo = [
      { goodId: 'wine', qty: 2, originPortId: 'athens', totalCost: 20 },
    ];
    const first = tradeEvents(state, {
      type: 'SellGoods',
      goodId: 'wine',
      qty: 1,
    });
    expect(first.map((event) => event.type)).toEqual([
      'TradeExecuted',
      'GoalReached',
    ]);
    expect(state.goals.pinnaceSavingsReached).toBe(true);
    const second = tradeEvents(state, {
      type: 'SellGoods',
      goodId: 'wine',
      qty: 1,
    });
    expect(second.map((event) => event.type)).toEqual(['TradeExecuted']);
  });

  it('matches a pre-command quote across 1000 seeded random trades', () => {
    let seed = 0x12345678;
    const random = (max: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % max;
    };
    let successes = 0;
    for (let trial = 0; trial < 10000 && successes < 1000; trial += 1) {
      const state = createWorld(data, { seed: trial, playerName: 'Captain' });
      const port = data.ports[random(data.ports.length)]!;
      const good = data.goods[random(data.goods.length)]!;
      const side = random(2) === 0 ? 'buy' : 'sell';
      const quantity = 1 + random(65);
      state.player.location =
        random(10) === 0 ? { kind: 'sea' } : { kind: 'port', portId: port.id };
      state.player.silver = random(10000);
      const foreignPort =
        data.ports[(data.ports.indexOf(port) + 1) % data.ports.length]!;
      state.player.ship.cargo = [
        {
          goodId: good.id,
          qty: 1 + random(20),
          totalCost: 90,
          originPortId: foreignPort.id,
        },
      ];
      const request = { portId: port.id, goodId: good.id, side, qty: quantity };
      const quote = quoteTrade(state, data, request);
      const before = structuredClone(state);
      const events = tradeEvents(state, {
        type: side === 'buy' ? 'BuyGoods' : 'SellGoods',
        goodId: good.id,
        qty: quantity,
      });
      if (!quote.ok) {
        expect(events[0]).toMatchObject({
          type: 'CommandRejected',
          reason: quote.reason,
        });
        expect(state.player.silver).toBe(before.player.silver);
        expect(state.player.ship.cargo).toEqual(before.player.ship.cargo);
        expect(state.ports).toEqual(before.ports);
        continue;
      }
      successes += 1;
      expect(events[0]).toMatchObject({
        type: 'TradeExecuted',
        side,
        qty: quantity,
        total: quote.total,
      });
      expect(state.player.silver).toBe(
        before.player.silver + (side === 'buy' ? -quote.total : quote.total),
      );
      expect(state.ports[port.id]!.market[good.id]!.stock).toBe(
        quote.stockAfter,
      );
      expect(
        state.player.ship.provisions +
          state.player.ship.cargo.reduce((sum, lot) => sum + lot.qty, 0),
      ).toBe(quote.holdAfter);
      if (side === 'sell') {
        expect(
          events
            .filter((event) => event.type === 'TradeProfit')
            .reduce((sum, event) => sum + event.profit, 0),
        ).toBe(quote.profit);
      }
    }
    expect(successes).toBe(1000);
  }, 60_000);
});
