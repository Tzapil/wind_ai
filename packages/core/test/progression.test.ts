import { describe, expect, it } from 'vitest';
import { BalanceSchema, GoodDefSchema, PortDefSchema, ShipDefSchema, WindDefSchema } from '../src/data/schemas.js';
import { statValue } from '../src/modifiers.js';
import { quoteTrade } from '../src/market.js';
import { awardProgressionEvent, canBuyShipTier, portAccess, titleNameKey } from '../src/progression.js';
import { step } from '../src/step.js';
import { createWorld } from '../src/world.js';
import { deserialize, serialize } from '../src/save.js';
import type { GameData, GameEvent } from '../src/types.js';
import goodsJson from '../../../data/goods.json';
import portsJson from '../../client/public/data/ports.json';
import shipJson from '../../../data/ship.json';
import windJson from '../../client/public/data/wind.json';
import balanceJson from '../../../data/balance.json';

const data: GameData = {
  goods: goodsJson.map((item) => GoodDefSchema.parse(item)),
  ports: portsJson.map((item) => PortDefSchema.parse(item)),
  ships: [ShipDefSchema.parse(shipJson)],
  wind: WindDefSchema.parse(windJson),
  balance: BalanceSchema.parse(balanceJson),
  nav: { cellKm: 1, width: 1, height: 1, originX: 0, originY: 0, bits: new Uint8Array([1]) },
};

function world() { return createWorld(data, { seed: 42, playerName: 'Captain' }); }

describe('A-04 progression', () => {
  it('uses friendship bands for duty, port access and neutral duty', () => {
    const state = world();
    const captain = state.captains[state.playerCaptainId]!;
    const rules = data.balance.progression;
    expect(statValue(state, data, captain.id, 'trade.duty', data.balance.duty,
      { nation: 'neutral' }).value).toBe(0.10);
    for (const [friendship, duty, access] of [
      [-100, null, 'closed'], [-31, null, 'closed'], [-30, 0.25, 'limited'],
      [-1, 0.25, 'limited'], [0, 0.12, 'normal'], [29, 0.12, 'normal'],
      [30, 0.07, 'nation'], [69, 0.07, 'nation'], [70, 0.03, 'ally'], [100, 0.03, 'ally'],
    ] as const) {
      captain.friendship.ottoman = friendship;
      captain.modVersion += 1;
      expect(portAccess(captain, 'ottoman', rules)).toBe(access);
      if (duty !== null) expect(statValue(state, data, captain.id, 'trade.duty', data.balance.duty,
        { nation: 'ottoman' }).value).toBeCloseTo(duty);
    }
    captain.friendship.ottoman = -31;
    state.player.location = { kind: 'port', portId: 'istanbul' };
    expect(quoteTrade(state, data, { portId: 'istanbul', goodId: 'wine', side: 'buy', qty: 1 }).reason)
      .toBe('port_closed');
  });

  it('claims titles sequentially in the capital and unlocks T1 at title 2', () => {
    const state = world();
    const captain = state.captains[state.playerCaptainId]!;
    expect(canBuyShipTier(captain, 1, data.balance.progression)).toBe(false);
    expect(step(state, [{ type: 'ChooseNation', nationId: 'ottoman' }], data))
      .toContainEqual({ type: 'NationChosen', nationId: 'ottoman' });
    expect(titleNameKey(captain)).toBe('titles.ottoman.1');
    state.player.location = { kind: 'port', portId: 'istanbul' };
    expect(step(state, [{ type: 'ClaimTitle' }], data))
      .toContainEqual({ type: 'CommandRejected', command: 'ClaimTitle', reason: 'fame_too_low' });
    captain.fame = 49;
    expect(step(state, [{ type: 'ClaimTitle' }], data))
      .toContainEqual({ type: 'CommandRejected', command: 'ClaimTitle', reason: 'fame_too_low' });
    captain.fame = 50;
    expect(step(state, [{ type: 'ClaimTitle' }], data))
      .toContainEqual({ type: 'TitleClaimed', level: 2, fee: 800 });
    expect(captain.silver).toBe(200);
    expect(canBuyShipTier(captain, 1, data.balance.progression)).toBe(true);
    expect(titleNameKey(captain)).toBe('titles.ottoman.2');
    captain.fame = 300;
    expect(step(state, [{ type: 'ClaimTitle' }], data))
      .toContainEqual({ type: 'CommandRejected', command: 'ClaimTitle', reason: 'not_enough_silver' });
    state.player.silver = 1800;
    expect(step(state, [{ type: 'ClaimTitle' }], data))
      .toContainEqual({ type: 'TitleClaimed', level: 3, fee: 1800 });
    expect(step(state, [{ type: 'ClaimTitle' }], data))
      .toContainEqual({ type: 'CommandRejected', command: 'ClaimTitle', reason: 'max_title' });
  });

  it('accrues turnover per nation and fame once per profitable voyage', () => {
    const state = world();
    const captain = state.captains[state.playerCaptainId]!;
    const trade = (total: number): GameEvent => ({ type: 'TradeExecuted', portId: 'istanbul',
      goodId: 'wine', side: 'sell', qty: 1, total });
    expect(awardProgressionEvent(data, captain, trade(1999), -1)).toEqual([]);
    expect(captain.turnoverRemainder.ottoman).toBe(1999);
    expect(awardProgressionEvent(data, captain, trade(1), -1))
      .toContainEqual({ type: 'FriendshipChanged', nationId: 'ottoman', amount: 1, total: 1 });
    expect(awardProgressionEvent(data, captain, {
      type: 'QuestCompleted', fame: 4, nationId: 'ottoman', friendship: 2,
    }, -1)).toEqual([
      { type: 'FameChanged', amount: 4, total: 4 },
      { type: 'FriendshipChanged', nationId: 'ottoman', amount: 2, total: 3 },
    ]);
    captain.stats.voyages.push({ fromPortId: 'athens', toPortId: 'istanbul',
      startTick: 200, endTick: 300, profit: 499 });
    const profit: GameEvent = { type: 'TradeProfit', portId: 'istanbul', goodId: 'wine', qty: 1,
      profit: 1, originPortId: 'athens', tags: ['trade'] };
    expect(awardProgressionEvent(data, captain, profit, 0)).toEqual([]);
    captain.stats.voyages[0]!.profit = 500;
    expect(awardProgressionEvent(data, captain, profit, 0))
      .toContainEqual({ type: 'FameChanged', amount: 1, total: 5 });
    captain.stats.voyages[0]!.profit = 499;
    expect(awardProgressionEvent(data, captain, profit, 0)).toEqual([]);
    captain.stats.voyages[0]!.profit = 500;
    expect(awardProgressionEvent(data, captain, profit, 0)).toEqual([]);
    expect(deserialize(serialize(state), data).captains[state.playerCaptainId]!.turnoverRemainder.ottoman).toBe(0);
  });

  it('prices donations across the 30 threshold and resets the weekly limit', () => {
    const state = world();
    const captain = state.captains[state.playerCaptainId]!;
    state.player.location = { kind: 'port', portId: 'istanbul' };
    state.player.silver = 50_000;
    captain.friendship.ottoman = 29;
    expect(step(state, [{ type: 'DonateToTreasury', points: 2 }], data))
      .toContainEqual({ type: 'TreasuryDonated', nationId: 'ottoman', points: 2, cost: 3000 });
    expect(captain.friendship.ottoman).toBe(31);
    expect(statValue(state, data, captain.id, 'trade.duty', data.balance.duty,
      { nation: 'ottoman' }).value).toBeCloseTo(0.07);
    expect(step(state, [{ type: 'DonateToTreasury', points: 8 }], data))
      .toContainEqual({ type: 'TreasuryDonated', nationId: 'ottoman', points: 8, cost: 16_000 });
    expect(step(state, [{ type: 'DonateToTreasury', points: 1 }], data))
      .toContainEqual({ type: 'CommandRejected', command: 'DonateToTreasury', reason: 'donation_limit' });
    state.tick = 7 * 600;
    expect(step(state, [{ type: 'DonateToTreasury', points: 1 }], data))
      .toContainEqual({ type: 'TreasuryDonated', nationId: 'ottoman', points: 1, cost: 2000 });
  });
});
