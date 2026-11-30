import type { CaptainId, GameData, NationId, WorldState } from './types.js';
import { skillEffects } from './skills.js';
import { friendshipModifiers } from './progression.js';

export type StatId =
  | 'ship.vmax' | 'ship.turn' | 'ship.hold' | 'ship.hullMax' | 'ship.armor' | 'ship.crewMax'
  | 'gun.reload' | 'gun.accuracy' | 'gun.damage' | 'gun.range'
  | 'boarding.power' | 'boarding.losses'
  | 'trade.duty' | 'trade.sellMul' | 'trade.buyMul' | 'crew.hirePrice'
  | 'provisions.consumption' | 'landing.findChance' | 'storm.damage' | 'xp.mul'
  | 'wind.beatingMul' | 'nav.tackOffsetKm' | 'trade.batchSize' | 'shipyard.priceMul';

export interface ModifierContext {
  inCombat?: boolean;
  nation?: NationId;
  goodCategory?: number;
}

export interface Modifier {
  source: {
    kind: 'skill' | 'ability' | 'item' | 'figurehead' | 'refit' | 'title'
      | 'friendship' | 'worldEvent' | 'pet' | 'profession' | 'legend' | 'debug';
    id: string;
  };
  stat: StatId;
  op: 'add' | 'mul';
  value: number;
  when?: ModifierContext;
}

type ModifierData = Pick<GameData, 'balance' | 'skills' | 'abilities'>;

export type ModifierProvider = (
  state: WorldState, data: ModifierData, captainId: CaptainId,
) => Modifier[];

type CacheEntry = { captainVersion: number; shipVersion: number; value: number; breakdown: Modifier[] };
const cache = new WeakMap<WorldState, Map<string, CacheEntry>>();
const debug = new WeakMap<WorldState, Map<CaptainId, Modifier[]>>();

function debugProvider(state: WorldState, _data: ModifierData, captainId: CaptainId): Modifier[] {
  return debug.get(state)?.get(captainId) ?? [];
}

/** Add new systems here; providers must bump modVersion when their sources change. */
export const modifierProviders: ModifierProvider[] = [debugProvider, (state, data, captainId) => {
  const captain = state.captains[captainId];
  return captain ? skillEffects(data.skills ?? [], data.abilities ?? [], captain) : [];
}, friendshipModifiers];

/** Only call from step; debug bonuses are intentionally session-local. */
export function setDebugModifier(state: WorldState, captainId: CaptainId, modifier: Modifier | null): void {
  const captain = state.captains[captainId];
  if (!captain) throw new RangeError(`Unknown captain: ${captainId}`);
  let byCaptain = debug.get(state);
  if (!byCaptain) {
    byCaptain = new Map();
    debug.set(state, byCaptain);
  }
  byCaptain.set(captainId, modifier ? [modifier] : []);
  captain.modVersion += 1;
}

function matches(when: ModifierContext | undefined, ctx: ModifierContext): boolean {
  if (!when) return true;
  return (when.inCombat === undefined || when.inCombat === ctx.inCombat)
    && (when.nation === undefined || when.nation === ctx.nation)
    && (when.goodCategory === undefined || when.goodCategory === ctx.goodCategory);
}

/** Returns a stat and every applied source, cached by actor versions and context. */
export function statValue(
  state: WorldState, data: ModifierData, captainId: CaptainId,
  stat: StatId, base: number, ctx: ModifierContext = {},
): { value: number; breakdown: Modifier[] } {
  const captain = state.captains[captainId];
  if (!captain) throw new RangeError(`Unknown captain: ${captainId}`);
  const shipVersion = captain.shipId ? state.ships[captain.shipId]?.modVersion ?? 0 : 0;
  const key = JSON.stringify([captainId, stat, base, ctx.inCombat, ctx.nation, ctx.goodCategory,
    !!data.skills, !!data.abilities]);
  let entries = cache.get(state);
  if (!entries) {
    entries = new Map();
    cache.set(state, entries);
  }
  const hit = entries.get(key);
  if (hit && hit.captainVersion === captain.modVersion && hit.shipVersion === shipVersion)
    return { value: hit.value, breakdown: [...hit.breakdown] };

  const breakdown = modifierProviders.flatMap((provider) => provider(state, data, captainId))
    .filter((modifier) => modifier.stat === stat && matches(modifier.when, ctx));
  const added = breakdown.filter((modifier) => modifier.op === 'add')
    .reduce((sum, modifier) => sum + modifier.value, base);
  const multiplied = breakdown.filter((modifier) => modifier.op === 'mul')
    .reduce((value, modifier) => value * (1 + modifier.value), added);
  const limits = data.balance.modifierLimits[stat];
  const value = Math.min(limits?.max ?? Infinity, Math.max(limits?.min ?? -Infinity, multiplied));
  entries.set(key, { captainVersion: captain.modVersion, shipVersion, value, breakdown });
  return { value, breakdown: [...breakdown] };
}
