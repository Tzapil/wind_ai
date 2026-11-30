import type { Command, GameData, GameEvent, RejectReason, Ship, WorldState } from './types.js';
import { canBuyShipTier, portAccess } from './progression.js';
import { statValue } from './modifiers.js';
import { playerShipId } from './actors.js';
import { formulaValue, xpToLevel } from './skills.js';

type ShipCommand = Extract<Command, { type: 'BuyShip' | 'RenameShip' }>;

export function shipPrice(state: WorldState, data: GameData, typeId: string, portId: string): number {
  const def = data.ships.find((item) => item.id === typeId);
  const port = data.ports.find((item) => item.id === portId);
  if (!def || !port) return 0;
  return Math.round(statValue(state, data, state.playerCaptainId,
    'shipyard.priceMul', def.price, { nation: port.nation }).value);
}

/** Validates the whole exchange before changing either actor or vessel. */
export function applyShipCommand(state: WorldState, command: ShipCommand, data: GameData): GameEvent {
  const reject = (reason: RejectReason): GameEvent => ({ type: 'CommandRejected', command: command.type, reason });
  const captain = state.captains[state.playerCaptainId]!;
  if (captain.location.kind !== 'port') return reject('not_in_port');
  const portId = captain.location.portId;
  const port = data.ports.find((item) => item.id === portId);
  if (!port) return reject('unknown_port');
  if (['closed', 'limited'].includes(portAccess(captain, port.nation, data.balance.progression)))
    return reject('service_unavailable');
  if (!command.name.trim() || command.name.trim().length > 60) return reject('invalid_command');
  const old = state.ships[playerShipId(state)]!;
  if (command.type === 'RenameShip') {
    old.name = command.name.trim();
    return { type: 'ShipRenamed', name: old.name };
  }
  const def = data.ships.find((item) => item.id === command.shipTypeId);
  if (!def) return reject('unknown_ship_type');
  if (def.tier === 0 || !def.shipyards.includes(port.id)) return reject('ship_not_sold_here');
  if (!canBuyShipTier(captain, def.tier, data.balance.progression)) return reject('title_too_low');
  if ((captain.skills.navigation?.level ?? 0) < def.navigation) return reject('navigation_too_low');
  if (old.crew > def.crewMax) return reject('crew_too_large');
  const hold = statValue(state, data, captain.id, 'ship.hold', def.hold).value;
  if (old.provisions + old.cargo.reduce((total, lot) => total + lot.qty, 0) > hold)
    return reject('sell_excess_cargo');
  const oldDef = data.ships.find((item) => item.id === old.typeId);
  if (!oldDef) return reject('unknown_ship_type');
  const tradeIn = Math.floor(oldDef.price * 0.5);
  const price = shipPrice(state, data, def.id, port.id);
  if (captain.silver + tradeIn < price) return reject('not_enough_silver');
  const id = `ship_${state.nextId++}`;
  state.ships[id] = {
    ...old,
    id,
    typeId: def.id,
    name: command.name.trim(),
    xp: { maneuverability: 0, armament: 0, construction: 0 },
    hull: def.hull,
    sailHp: def.sailHp,
    refitLevel: 0,
    slots: {},
    ammo: {},
    paint: null,
    modVersion: 0,
  };
  delete state.ships[old.id];
  captain.shipId = id;
  captain.silver += tradeIn - price;
  captain.modVersion += 1;
  return { type: 'ShipBought', shipTypeId: def.id, name: command.name.trim(), price, tradeIn };
}

/** Ship experience follows authored event rules; stage 1A grants no stat bonuses. */
export function awardShipXp(ship: Ship, data: GameData, event: GameEvent): void {
  for (const rule of data.xpRules ?? []) {
    if (rule.event !== event.type || !rule.shipBranch) continue;
    let amount = formulaValue(rule, event);
    for (const condition of rule.mulIf ?? []) if (Object.entries(condition.cond).every(([key, value]) =>
      (event as unknown as Record<string, unknown>)[key] === value)) amount *= condition.mul;
    const gained = Math.floor(Math.max(0, amount));
    if (!Number.isSafeInteger(gained) || gained === 0) continue;
    ship.xp[rule.shipBranch] = Math.min(Math.ceil(xpToLevel(10) / 4), ship.xp[rule.shipBranch] + gained);
  }
}

export function shipXpLevel(xp: number): number {
  for (let level = 10; level >= 1; level -= 1) if (xp >= Math.ceil(xpToLevel(level) / 4)) return level;
  return 1;
}
