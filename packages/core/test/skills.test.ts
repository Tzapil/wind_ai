import { describe, expect, it } from 'vitest';
import { AbilityDefSchema, BalanceSchema, GoodDefSchema, PortDefSchema, ShipDefSchema, SkillDefSchema, WindDefSchema, XpRuleSchema } from '../src/data/schemas.js';
import { quoteTrade } from '../src/market.js';
import { statValue } from '../src/modifiers.js';
import { awardEventXp, applySkillCommand, availableTradeCategory, xpToLevel } from '../src/skills.js';
import { step } from '../src/step.js';
import type { GameData, WorldState } from '../src/types.js';
import { createWorld } from '../src/world.js';
import goodsJson from '../../../data/goods.json';
import portsJson from '../../client/public/data/ports.json';
import shipJson from '../../../data/ship.json';
import windJson from '../../client/public/data/wind.json';
import balanceJson from '../../../data/balance.json';
import skillsJson from '../../../data/skills.json';
import abilitiesJson from '../../../data/abilities.json';
import rulesJson from '../../../data/xp-rules.json';

const data: GameData = {
  goods: goodsJson.map((value) => GoodDefSchema.parse(value)),
  ports: portsJson.map((value) => PortDefSchema.parse(value)),
  ships: [ShipDefSchema.parse(shipJson)],
  wind: WindDefSchema.parse(windJson),
  balance: BalanceSchema.parse(balanceJson),
  skills: skillsJson.map((value) => SkillDefSchema.parse(value)),
  abilities: abilitiesJson.map((value) => AbilityDefSchema.parse(value)),
  xpRules: rulesJson.map((value) => XpRuleSchema.parse(value)),
  nav: { cellKm: 1, width: 1, height: 1, originX: 0, originY: 0, bits: new Uint8Array([1]) },
};

function world(): WorldState { return createWorld(data, { seed: 1, playerName: 'Captain' }); }

describe('A-03 skills', () => {
  it('uses rounded 50 × level^1.6 thresholds and awards points every five levels', () => {
    expect([5, 10, 15, 25, 30, 40].map(xpToLevel)).toEqual([951, 6687, 20100, 78650, 127481, 272332]);
    const state = world();
    const captain = state.captains[state.playerCaptainId]!;
    const levels = awardEventXp(state, data, captain, {
      type: 'TradeProfit', portId: 'venice', goodId: 'wine', qty: 1,
      profit: 6687, originPortId: 'athens', tags: ['trade'],
    });
    expect(captain.skills.trading).toMatchObject({ level: 10, xp: 6687, maxLevel: 10 });
    expect(captain.abilityPoints).toBe(2);
    expect(levels.at(-1)).toEqual({ type: 'SkillLeveled', skillId: 'trading', level: 10 });
  });

  it('applies event rules, including storm multiplier and zero profit floor', () => {
    const state = world();
    const captain = state.captains[state.playerCaptainId]!;
    awardEventXp(state, data, captain, { type: 'DistanceSailed', km: 100, inStorm: false });
    awardEventXp(state, data, captain, { type: 'DistanceSailed', km: 100, inStorm: true });
    awardEventXp(state, data, captain, {
      type: 'TradeProfit', portId: 'venice', goodId: 'wine', qty: 1,
      profit: -100, originPortId: 'athens', tags: ['trade'],
    });
    expect(captain.skills.navigation!.xp).toBe(400);
    expect(captain.skills.trading!.xp).toBe(0);
  });

  it('emits DistanceSailed on the hour and carries fractional kilometres', () => {
    const state = world();
    state.tick = 224;
    state.captains[state.playerCaptainId]!.sailedKm = 3.5;
    const events = step(state, [], data);
    expect(events).toContainEqual({ type: 'DistanceSailed', km: 3, inStorm: false });
    expect(state.captains[state.playerCaptainId]!.sailedKm).toBe(0.5);
    expect(state.captains[state.playerCaptainId]!.skills.navigation!.xp).toBe(3);
  });

  it('buys Shrewd Trader at a teacher and shows its 3% sale modifier', () => {
    const state = world();
    const captain = state.captains[state.playerCaptainId]!;
    captain.skills.trading = { level: 5, xp: xpToLevel(5), maxLevel: 5, master: false };
    captain.abilityPoints = 1;
    expect(step(state, [{ type: 'BuyAbility', abilityId: 'shrewd_trader' }], data))
      .toContainEqual({ type: 'AbilityBought', abilityId: 'shrewd_trader', cost: 100 });
    const result = statValue(state, data, captain.id, 'trade.sellMul', data.balance.sellFactor);
    expect(result.breakdown).toContainEqual({
      source: { kind: 'ability', id: 'shrewd_trader' }, stat: 'trade.sellMul', op: 'mul', value: 0.03,
    });
    expect(result.value).toBeCloseTo(0.92 * 1.005 * 1.03);
    expect(captain.silver).toBe(data.balance.startSilver - 100);
  });

  it('enforces seven masteries and resets a renounced skill without duplicating points', () => {
    const state = world();
    const captain = state.captains[state.playerCaptainId]!;
    captain.skills.trading = { level: 40, xp: xpToLevel(40), maxLevel: 40, master: false };
    for (let index = 0; index < 7; index += 1)
      captain.skills[`extra_${index}`] = { level: 30, xp: xpToLevel(30), maxLevel: 30, master: true };
    expect(applySkillCommand(state, { type: 'BecomeMaster', skillId: 'trading' }, data))
      .toMatchObject({ type: 'CommandRejected', reason: 'master_limit' });
    delete captain.skills.extra_0;
    expect(applySkillCommand(state, { type: 'BecomeMaster', skillId: 'trading' }, data))
      .toEqual({ type: 'MasteryChanged', skillId: 'trading', master: true });
    expect(applySkillCommand(state, { type: 'RenounceMaster', skillId: 'trading' }, data))
      .toEqual({ type: 'MasteryChanged', skillId: 'trading', master: false });
    expect(captain.skills.trading).toMatchObject({ level: 30, xp: xpToLevel(30), maxLevel: 40, master: false });
    expect(captain.silver).toBe(data.balance.startSilver - data.balance.skills.renounceCost);
  });

  it('opens trade categories at 5, 15, and 30', () => {
    expect([1, 4, 5, 14, 15, 29, 30].map(availableTradeCategory))
      .toEqual([1, 1, 2, 2, 3, 3, 4]);
    const state = world();
    const port = data.ports.find((candidate) =>
      Object.entries(candidate.market).some(([id, entry]) => entry.sells && data.goods.find((good) => good.id === id)?.category === 2))!;
    const goodId = Object.keys(port.market).find((id) =>
      port.market[id]!.sells && data.goods.find((good) => good.id === id)?.category === 2)!;
    state.captains[state.playerCaptainId]!.location = { kind: 'port', portId: port.id };
    const shipId = state.captains[state.playerCaptainId]!.shipId!;
    expect(quoteTrade(state, data, { portId: port.id, goodId, side: 'buy', qty: 1 }, shipId).reason)
      .toBe('skill_level_low');
    state.captains[state.playerCaptainId]!.skills.trading!.level = 5;
    expect(quoteTrade(state, data, { portId: port.id, goodId, side: 'buy', qty: 1 }, shipId).reason)
      .not.toBe('skill_level_low');
  });
});
