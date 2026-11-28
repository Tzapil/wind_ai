import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import balance from '../../client/public/data/balance.json';
import goods from '../../client/public/data/goods.json';
import ports from '../../client/public/data/ports.json';
import ship from '../../client/public/data/ship.json';
import wind from '../../client/public/data/wind.json';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
} from '../src/data/schemas.js';
import { quoteTrade } from '../src/market.js';
import { parseNavGrid } from '../src/nav/navgrid.js';
import { step } from '../src/step.js';
import type { GameData, GameEvent, WorldState } from '../src/types.js';
import { createWorld } from '../src/world.js';

const data: GameData = {
  goods: goods.map((item) => GoodDefSchema.parse(item)),
  ports: ports.map((item) => PortDefSchema.parse(item)),
  ships: [ShipDefSchema.parse(ship)],
  wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance),
  nav: parseNavGrid(
    await readFile(
      new URL('../../client/public/data/navgrid.bin', import.meta.url),
    ),
  ),
};

function tradeProfit(events: GameEvent[]): number {
  return events.reduce(
    (sum, event) => sum + (event.type === 'TradeProfit' ? event.profit : 0),
    0,
  );
}

function sailTo(state: WorldState, portId: string): void {
  expect(step(state, [{ type: 'LeavePort' }], data)).toContainEqual({
    type: 'PortLeft',
    portId: state.stats.voyages.at(-1)?.fromPortId,
  });
  expect(step(state, [{ type: 'SetCourseToPort', portId }], data)).toContainEqual(
    expect.objectContaining({ type: 'CourseSet' }),
  );
  const port = data.ports.find((item) => item.id === portId)!;
  state.player.ship.x = port.anchorage.x;
  state.player.ship.y = port.anchorage.y;
  expect(step(state, [], data)).toContainEqual({ type: 'PortEntered', portId });
}

describe('statistics', () => {
  it('counts executed trades and all foreign profits, excluding rejected trades', () => {
    const state = createWorld(data, { seed: 17, playerName: 'Captain' });
    const rejected = step(
      state,
      [{ type: 'BuyGoods', goodId: 'wine', qty: 100000 }],
      data,
    );
    expect(rejected).toContainEqual(
      expect.objectContaining({ type: 'CommandRejected' }),
    );
    expect(state.stats.tradesCount).toBe(0);
    expect(state.stats.totalProfit).toBe(0);

    step(state, [{ type: 'BuyGoods', goodId: 'wine', qty: 5 }], data);
    step(state, [{ type: 'SellGoods', goodId: 'wine', qty: 5 }], data);
    expect(state.stats.tradesCount).toBe(2);
    expect(state.stats.totalProfit).toBe(0);
  });

  it('records two consecutive voyages with their destination sales', () => {
    const state = createWorld(data, { seed: 18, playerName: 'Captain' });
    const firstBuy = step(
      state,
      [{ type: 'BuyGoods', goodId: 'wine', qty: 10 }],
      data,
    );
    expect(firstBuy[0]?.type).toBe('TradeExecuted');
    const firstCost = state.player.ship.cargo[0]!.totalCost;

    sailTo(state, 'istanbul');
    const firstQuote = quoteTrade(state, data, {
      portId: 'istanbul',
      goodId: 'wine',
      side: 'sell',
      qty: 10,
    });
    expect(firstQuote.ok).toBe(true);
    const firstProfit = firstQuote.total - firstCost;
    const firstSale = step(
      state,
      [{ type: 'SellGoods', goodId: 'wine', qty: 10 }],
      data,
    );
    expect(tradeProfit(firstSale)).toBe(firstProfit);

    step(state, [{ type: 'BuyGoods', goodId: 'copper', qty: 10 }], data);
    const secondCost = state.player.ship.cargo[0]!.totalCost;
    sailTo(state, 'alexandria');
    const secondQuote = quoteTrade(state, data, {
      portId: 'alexandria',
      goodId: 'copper',
      side: 'sell',
      qty: 10,
    });
    expect(secondQuote.ok).toBe(true);
    const secondProfit = secondQuote.total - secondCost;
    const secondSale = step(
      state,
      [{ type: 'SellGoods', goodId: 'copper', qty: 10 }],
      data,
    );
    expect(tradeProfit(secondSale)).toBe(secondProfit);

    expect(state.stats.voyages).toEqual([
      {
        fromPortId: 'athens',
        toPortId: 'istanbul',
        startTick: expect.any(Number),
        endTick: expect.any(Number),
        profit: firstProfit,
      },
      {
        fromPortId: 'istanbul',
        toPortId: 'alexandria',
        startTick: expect.any(Number),
        endTick: expect.any(Number),
        profit: secondProfit,
      },
    ]);
    expect(state.stats.totalProfit).toBe(firstProfit + secondProfit);
    expect(state.stats.tradesCount).toBe(4);
  });

  it('credits a sale before departure in the same tick to the previous voyage', () => {
    const state = createWorld(data, { seed: 19, playerName: 'Captain' });
    step(state, [{ type: 'BuyGoods', goodId: 'wine', qty: 5 }], data);
    sailTo(state, 'istanbul');
    const events = step(
      state,
      [
        { type: 'SellGoods', goodId: 'wine', qty: 5 },
        { type: 'LeavePort' },
      ],
      data,
    );
    const profit = tradeProfit(events);
    expect(events.map((event) => event.type)).toEqual([
      'TradeExecuted',
      'TradeProfit',
      'PortLeft',
    ]);
    expect(state.stats.voyages[0]?.profit).toBe(profit);
    expect(state.stats.voyages[1]?.profit).toBe(0);
    expect(state.stats.voyages[1]?.endTick).toBeNull();
    expect(state.stats.totalProfit).toBe(profit);
    expect(state.stats.tradesCount).toBe(2);
  });
});
