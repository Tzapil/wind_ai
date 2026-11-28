import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
} from '../src/data/schemas.js';
import { unitPrice } from '../src/market.js';
import { parseNavGrid } from '../src/nav/navgrid.js';
import { step } from '../src/step.js';
import type { GameData, WorldState } from '../src/types.js';
import { createWorld } from '../src/world.js';
import balance from '../../client/public/data/balance.json';
import goods from '../../client/public/data/goods.json';
import ports from '../../client/public/data/ports.json';
import ship from '../../client/public/data/ship.json';
import wind from '../../client/public/data/wind.json';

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

function expectCurrentPrices(state: WorldState, portId: string): void {
  const note = state.player.notes[portId]!;
  const port = data.ports.find((item) => item.id === portId)!;
  expect(Object.keys(note.goods)).toHaveLength(data.goods.length);
  for (const good of data.goods) {
    const stock = state.ports[portId]!.market[good.id]!.stock;
    expect(note.goods[good.id]).toEqual({
      buy: port.market[good.id]!.sells
        ? unitPrice(data, portId, good.id, stock, 'buy')
        : null,
      sell: unitPrice(data, portId, good.id, stock, 'sell'),
    });
  }
}

describe('trade notes', () => {
  it('records the starting port and destination prices on entry without refreshing other ports', () => {
    const state = createWorld(data, { seed: 4, playerName: 'Captain' });
    expect(Object.keys(state.player.notes)).toEqual(['athens']);
    expect(state.player.notes.athens!.seenAtTick).toBe(state.tick);
    expectCurrentPrices(state, 'athens');
    const athensNote = structuredClone(state.player.notes.athens);

    step(state, [{ type: 'LeavePort' }], data);
    expect(
      step(state, [{ type: 'SetCourseToPort', portId: 'istanbul' }], data),
    ).toContainEqual(expect.objectContaining({ type: 'CourseSet' }));
    const destination = data.ports.find((port) => port.id === 'istanbul')!;
    state.player.ship.x = destination.anchorage.x;
    state.player.ship.y = destination.anchorage.y;
    expect(step(state, [], data)).toContainEqual({
      type: 'PortEntered',
      portId: 'istanbul',
    });
    expect(state.player.notes.istanbul!.seenAtTick).toBe(state.tick);
    expectCurrentPrices(state, 'istanbul');
    expect(state.player.notes.athens).toEqual(athensNote);
    expect(Object.keys(state.player.notes)).toEqual(['athens', 'istanbul']);

    state.tick = 599;
    step(state, [], data);
    expect(state.player.notes.athens).toEqual(athensNote);
  });

  it('refreshes all prices after each successful trade and leaves notes unchanged on rejection', () => {
    const state = createWorld(data, { seed: 5, playerName: 'Captain' });
    const before = structuredClone(state.player.notes.athens);
    state.ports.athens!.market.wine!.stock = 100;
    state.player.silver = 10000;
    const buy = step(
      state,
      [{ type: 'BuyGoods', goodId: 'wine', qty: 40 }],
      data,
    );
    expect(buy).toContainEqual(
      expect.objectContaining({ type: 'TradeExecuted' }),
    );
    expect(state.player.notes.athens!.seenAtTick).toBe(200);
    expectCurrentPrices(state, 'athens');
    expect(state.player.notes.athens).not.toEqual(before);

    const afterBuy = structuredClone(state.player.notes.athens);
    const rejected = step(
      state,
      [{ type: 'BuyGoods', goodId: 'wine', qty: 100000 }],
      data,
    );
    expect(rejected).toContainEqual(
      expect.objectContaining({ type: 'CommandRejected' }),
    );
    expect(state.player.notes.athens).toEqual(afterBuy);

    const sell = step(
      state,
      [{ type: 'SellGoods', goodId: 'wine', qty: 40 }],
      data,
    );
    expect(sell).toContainEqual(
      expect.objectContaining({ type: 'TradeExecuted' }),
    );
    expect(state.player.notes.athens!.seenAtTick).toBe(202);
    expectCurrentPrices(state, 'athens');
    expect(Object.keys(state.player.notes)).toEqual(['athens']);
  });
});
