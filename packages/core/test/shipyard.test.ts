import { describe, expect, it } from 'vitest';
import { AbilityDefSchema, BalanceSchema, GoodDefSchema, PortDefSchema, ShipDefSchema, SkillDefSchema, WindDefSchema, XpRuleSchema } from '../src/data/schemas.js';
import { createWorld } from '../src/world.js';
import { step } from '../src/step.js';
import { serialize, deserialize } from '../src/save.js';
import { awardShipXp, shipXpLevel } from '../src/shipyard.js';
import type { GameData, WorldState } from '../src/types.js';
import goods from '../../../data/goods.json';
import ports from '../../client/public/data/ports.json';
import ships from '../../../data/ships.json';
import wind from '../../client/public/data/wind.json';
import balance from '../../../data/balance.json';
import skills from '../../../data/skills.json';
import abilities from '../../../data/abilities.json';
import xpRules from '../../../data/xp-rules.json';

const data: GameData = {
  goods: GoodDefSchema.array().parse(goods), ports: PortDefSchema.array().parse(ports),
  ships: ShipDefSchema.array().parse(ships), wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance), skills: SkillDefSchema.array().parse(skills),
  abilities: AbilityDefSchema.array().parse(abilities), xpRules: XpRuleSchema.array().parse(xpRules),
  nav: { cellKm: 1, width: 1, height: 1, originX: 0, originY: 0, bits: new Uint8Array([1]) },
};
const buy = (state: WorldState, type = 'pinnace') => step(state,
  [{ type: 'BuyShip', shipTypeId: type, name: 'Santa Lucia' }], data);
function ready() {
  const state = createWorld(data, { seed: 7, playerName: 'Captain', shipName: 'Old Friend' });
  state.player.silver = 10_000;
  const captain = state.captains[state.playerCaptainId]!;
  captain.titleLevel = 2;
  captain.skills.navigation!.level = 10;
  return state;
}

describe('A-06 shipyard', () => {
  it('enforces title, Navigation, silver and the port offer', () => {
    const state = ready();
    const captain = state.captains[state.playerCaptainId]!;
    captain.titleLevel = 1;
    expect(buy(state)).toContainEqual(expect.objectContaining({ reason: 'title_too_low' }));
    captain.titleLevel = 2; captain.skills.navigation!.level = 9;
    expect(buy(state)).toContainEqual(expect.objectContaining({ reason: 'navigation_too_low' }));
    captain.skills.navigation!.level = 10;
    state.player.silver = 100;
    expect(buy(state)).toContainEqual(expect.objectContaining({ reason: 'not_enough_silver' }));
    state.player.silver = 10_000;
    expect(buy(state, 'unknown')).toContainEqual(expect.objectContaining({ reason: 'unknown_ship_type' }));
    state.player.location = { kind: 'port', portId: 'lisbon' };
    expect(buy(state)).toContainEqual(expect.objectContaining({ reason: 'ship_not_sold_here' }));
  });

  it('rejects oversized load or crew without changing money or ship', () => {
    const state = ready();
    const oldId = state.captains[state.playerCaptainId]!.shipId;
    state.player.ship.provisions = 161;
    expect(buy(state)).toContainEqual(expect.objectContaining({ reason: 'sell_excess_cargo' }));
    state.player.ship.provisions = 10;
    state.player.ship.crew = 21;
    expect(buy(state)).toContainEqual(expect.objectContaining({ reason: 'crew_too_large' }));
    expect(state.captains[state.playerCaptainId]!.shipId).toBe(oldId);
    expect(state.player.silver).toBe(10_000);
  });

  it('transfers cargo and crew, recalculates capacity, sells the old vessel and persists the new name', () => {
    const state = ready();
    state.player.ship.cargo = [{ goodId: 'wine', qty: 40, totalCost: 200, originPortId: 'athens' }];
    const oldId = state.captains[state.playerCaptainId]!.shipId!;
    const events = buy(state);
    expect(events).toContainEqual(expect.objectContaining({ type: 'ShipBought', price: 4000, tradeIn: 0 }));
    const captain = state.captains[state.playerCaptainId]!;
    const vessel = state.ships[captain.shipId!]!;
    expect(vessel.id).not.toBe(oldId);
    expect(state.ships[oldId]).toBeUndefined();
    expect(vessel).toMatchObject({ typeId: 'pinnace', name: 'Santa Lucia', crew: 8, hull: 550, sailHp: 150 });
    expect(vessel.cargo).toEqual(state.player.ship.cargo);
    expect(state.player.silver).toBe(6000);
    expect(state.player.ship.typeId).toBe('pinnace');
    expect(deserialize(serialize(state), data).ships[vessel.id]?.name).toBe('Santa Lucia');
    expect(step(state, [{ type: 'RenameShip', name: 'New Name' }], data)).toContainEqual({ type: 'ShipRenamed', name: 'New Name' });
    expect(state.ships[vessel.id]?.name).toBe('New Name');
  });

  it('keeps three XP branches on the ship and loses them on sale', () => {
    const state = ready();
    const old = state.ships[state.captains[state.playerCaptainId]!.shipId!]!;
    awardShipXp(old, data, { type: 'DistanceSailed', km: 20, inStorm: false });
    awardShipXp(old, data, { type: 'TradeProfit', portId: 'athens', goodId: 'wine', qty: 1,
      profit: 75, originPortId: 'genoa', tags: ['trade'] });
    awardShipXp(old, data, { type: 'CannonHit' });
    expect(old.xp).toEqual({ maneuverability: 20, armament: 1, construction: 75 });
    step(state, [{ type: 'BuyShip', shipTypeId: 'pinnace', name: 'New' }], data);
    const vessel = state.ships[state.captains[state.playerCaptainId]!.shipId!]!;
    expect(vessel.xp).toEqual({ maneuverability: 0, armament: 0, construction: 0 });
    expect(old.id).not.toBe(vessel.id);
    expect(shipXpLevel(0)).toBe(1);
    expect(buy(state, 'xebec')).toContainEqual(expect.objectContaining({
      type: 'ShipBought', price: 4500, tradeIn: 2000,
    }));
    const third = state.ships[state.captains[state.playerCaptainId]!.shipId!]!;
    expect(third.xp).toEqual({ maneuverability: 0, armament: 0, construction: 0 });
    expect(state.player.silver).toBe(3500);
  });

  it('migrates a version 7 save to named ship records without changing the old save', () => {
    const state = ready();
    const save = serialize(state);
    const legacy = structuredClone(save);
    legacy.schemaVersion = 7;
    const old = legacy.state as WorldState;
    old.schemaVersion = 7;
    delete (old as Partial<WorldState>).agents;
    delete (old as Partial<WorldState>).traffic;
    delete (old.rng as { agents?: unknown }).agents;
    for (const ship of Object.values(old.ships)) {
      delete (ship as Partial<typeof ship>).name;
      delete (ship as Partial<typeof ship>).xp;
    }
    const before = structuredClone(legacy);
    const loaded = deserialize(legacy, data);
    expect(loaded.schemaVersion).toBe(11);
    expect(loaded.ships.ship_1?.name).toBe('');
    expect(loaded.ships.ship_1?.xp).toEqual({ maneuverability: 0, armament: 0, construction: 0 });
    expect(legacy).toEqual(before);
  });
});
