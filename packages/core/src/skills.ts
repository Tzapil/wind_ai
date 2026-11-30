import type { AbilityDef, SkillDef, XpRule } from './data/schemas.js';
import type { Captain, Command, GameData, GameEvent, RejectReason, WorldState } from './types.js';
import { statValue, type Modifier, type StatId } from './modifiers.js';
import { portAccess } from './progression.js';

/** Total experience needed to reach a level, starting at level one. */
export function xpToLevel(level: number): number {
  if (!Number.isInteger(level) || level < 1 || level > 100)
    throw new RangeError('Skill level must be 1..100');
  let total = 0;
  for (let current = 1; current < level; current += 1)
    total += Math.round(50 * current ** 1.6);
  return total;
}

export function formulaValue(rule: XpRule, event: GameEvent): number {
  const formula = rule.formula;
  if (formula.kind === 'const') return formula.value;
  const raw = (event as unknown as Record<string, unknown>)[formula.field];
  if (formula.kind === 'table') return formula.values[String(raw)] ?? 0;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(formula.min ?? -Infinity, raw / formula.div);
}

/** Awards integer XP from authored event rules; called only by step. */
export function awardEventXp(state: WorldState, data: GameData, captain: Captain, event: GameEvent): GameEvent[] {
  const gained: GameEvent[] = [];
  for (const rule of data.xpRules ?? []) {
    if (rule.event !== event.type || !rule.skill || !captain.skills[rule.skill]) continue;
    let amount = formulaValue(rule, event);
    for (const condition of rule.mulIf ?? []) {
      if (Object.entries(condition.cond).every(([key, value]) =>
        (event as unknown as Record<string, unknown>)[key] === value)) amount *= condition.mul;
    }
    amount = Math.floor(Math.max(0, statValue(state, data, captain.id, 'xp.mul', amount).value));
    if (!Number.isSafeInteger(amount) || amount === 0) continue;
    const progress = captain.skills[rule.skill]!;
    const cap = progress.master ? 100 : 30;
    progress.xp = Math.min(xpToLevel(cap), progress.xp + amount);
    while (progress.level < cap && progress.xp >= xpToLevel(progress.level + 1)) {
      progress.level += 1;
      if (progress.level > progress.maxLevel) {
        progress.maxLevel = progress.level;
        if (progress.level % 5 === 0) captain.abilityPoints += 1;
      }
      captain.modVersion += 1;
      gained.push({ type: 'SkillLeveled', skillId: rule.skill, level: progress.level });
    }
  }
  return gained;
}

export function availableTradeCategory(level: number): number {
  return level >= 30 ? 4 : level >= 15 ? 3 : level >= 5 ? 2 : 1;
}

type SkillCommand = Extract<Command, { type: 'BuyAbility' | 'BecomeMaster' | 'RenounceMaster' }>;

/** Teacher transactions share one validation path and never mutate on rejection. */
export function applySkillCommand(state: WorldState, command: SkillCommand, data: GameData): GameEvent {
  const captain = state.captains[state.playerCaptainId]!;
  const skillId = command.type === 'BuyAbility'
    ? data.abilities?.find((ability) => ability.id === command.abilityId)?.skillId
    : command.skillId;
  const skill = data.skills?.find((item) => item.id === skillId);
  const progress = skillId ? captain.skills[skillId] : undefined;
  const reject = (reason: RejectReason): GameEvent => ({ type: 'CommandRejected', command: command.type, reason });
  if (!skill || !progress) return reject('skill_locked');
  if (captain.location.kind !== 'port' || !skill.teachers.includes(captain.location.portId))
    return reject('no_teacher');
  const portId = captain.location.portId;
  const nation = data.ports.find((port) => port.id === portId)?.nation;
  if (nation && ['closed', 'limited'].includes(portAccess(captain, nation, data.balance.progression)))
    return reject('service_unavailable');
  if (command.type === 'BuyAbility') {
    const ability = data.abilities?.find((item) => item.id === command.abilityId);
    if (!ability) return reject('invalid_command');
    if (captain.abilities.includes(ability.id)) return reject('ability_owned');
    if (progress.level < ability.requiredLevel) return reject('skill_level_low');
    if (captain.abilityPoints < 1) return reject('not_enough_ability_points');
    if (captain.silver < ability.cost) return reject('not_enough_silver');
    captain.silver -= ability.cost;
    captain.abilityPoints -= 1;
    captain.abilities.push(ability.id);
    captain.modVersion += 1;
    return { type: 'AbilityBought', abilityId: ability.id, cost: ability.cost };
  }
  if (command.type === 'BecomeMaster') {
    if (progress.master) return reject('invalid_command');
    if (progress.level < 30) return reject('skill_level_low');
    const limit = data.balance.skills.masterLimit;
    if (Object.values(captain.skills).filter((value) => value.master).length >= limit)
      return reject('master_limit');
    progress.master = true;
    captain.modVersion += 1;
    return { type: 'MasteryChanged', skillId: skill.id, master: true };
  }
  if (!progress.master) return reject('not_master');
  if (captain.silver < data.balance.skills.renounceCost) return reject('not_enough_silver');
  captain.silver -= data.balance.skills.renounceCost;
  progress.master = false;
  progress.level = 30;
  progress.xp = xpToLevel(30);
  captain.modVersion += 1;
  return { type: 'MasteryChanged', skillId: skill.id, master: false };
}

export function initialSkills(definitions: readonly SkillDef[]): Captain['skills'] {
  const starting = definitions.length ? definitions.filter((skill) => skill.startsUnlocked)
    : ['navigation', 'trading', 'gunnery', 'boarding'].map((id) => ({ id }));
  return Object.fromEntries(starting
    .map((skill) => [skill.id, { level: 1, xp: 0, master: false, maxLevel: 1 }]));
}

export function skillEffects(skills: readonly SkillDef[], abilities: readonly AbilityDef[], captain: Captain): Modifier[] {
  const effects: Modifier[] = [];
  for (const skill of skills) {
    const level = captain.skills[skill.id]?.level ?? 0;
    for (const effect of skill.perLevel) if (level > 0) effects.push({
      source: { kind: 'skill', id: skill.id }, ...effect, stat: effect.stat as StatId,
      value: effect.value * level,
    });
  }
  for (const ability of abilities) {
    if (!captain.abilities.includes(ability.id)) continue;
    for (const effect of ability.passive ?? []) effects.push({
      source: { kind: 'ability', id: ability.id }, ...effect, stat: effect.stat as StatId,
    });
  }
  return effects;
}
