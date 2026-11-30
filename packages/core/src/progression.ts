import type { Captain, Command, GameData, GameEvent, NationId, RejectReason, WorldState } from './types.js';
import type { Modifier } from './modifiers.js';
import { gameTimeOf } from './time.js';

type Progression = GameData['balance']['progression'];
type PortAccess = 'closed' | 'limited' | 'normal' | 'nation' | 'ally';

/** Returns the friendship band for a nation; neutral ports have no band. */
export function friendshipBand(captain: Captain, nationId: NationId, rules: Progression) {
  if (nationId === 'neutral') return null;
  const friendship = captain.friendship[nationId] ?? 0;
  return rules.friendshipBands.find((band) => friendship >= band.min && friendship <= band.max) ?? null;
}

/** Service tier in a port, including neutral ports. */
export function portAccess(captain: Captain, nationId: NationId, rules: Progression): PortAccess {
  return friendshipBand(captain, nationId, rules)?.service ?? 'normal';
}

/** Ship tiers available to a captain at the current stage. */
export function canBuyShipTier(captain: Captain, tier: number, rules: Progression): boolean {
  return tier <= 0 || (tier === 1 && captain.titleLevel >= rules.firstShipTierTitle);
}

/** Localization key for the captain's title. */
export function titleNameKey(captain: Captain): string {
  const ladder = captain.nationId === 'ottoman' ? 'ottoman' : 'european';
  return `titles.${ladder}.${captain.titleLevel}`;
}

/** Modifier sources for port duties and shipyard discounts. */
export function friendshipModifiers(state: WorldState, data: Pick<GameData, 'balance'>, captainId: string): Modifier[] {
  const captain = state.captains[captainId];
  if (!captain || !captain.friendship) return [];
  const rules = data.balance.progression;
  const result: Modifier[] = [{
    source: { kind: 'friendship', id: 'neutral' }, stat: 'trade.duty',
    op: 'add', value: rules.neutralDuty - data.balance.duty, when: { nation: 'neutral' },
  }];
  for (const nation of Object.keys(captain.friendship)) {
    const band = friendshipBand(captain, nation, rules);
    if (!band) continue;
    if (band.duty !== null) result.push({
      source: { kind: 'friendship', id: nation }, stat: 'trade.duty',
      op: 'add', value: band.duty - data.balance.duty, when: { nation },
    });
    if (band.shipyardDiscount > 0) result.push({
      source: { kind: 'friendship', id: nation }, stat: 'shipyard.priceMul',
      op: 'add', value: -band.shipyardDiscount, when: { nation },
    });
  }
  if (captain.titleLevel >= rules.stageMaxTitle) result.push({
    source: { kind: 'title', id: String(rules.stageMaxTitle) }, stat: 'shipyard.priceMul',
    op: 'add', value: -rules.titleShipyardDiscount,
  });
  return result;
}

function changeFriendship(captain: Captain, nationId: NationId, amount: number, rules: Progression): GameEvent | null {
  if (nationId === 'neutral' || amount === 0) return null;
  const old = captain.friendship[nationId] ?? 0;
  const total = Math.max(rules.friendshipMin, Math.min(rules.friendshipMax, old + amount));
  if (total === old) return null;
  captain.friendship[nationId] = total;
  captain.modVersion += 1;
  return { type: 'FriendshipChanged', nationId, amount: total - old, total };
}

function changeFame(captain: Captain, amount: number): GameEvent | null {
  if (!Number.isSafeInteger(amount) || amount === 0) return null;
  const total = Math.max(0, captain.fame + amount);
  if (total === captain.fame) return null;
  const changed = total - captain.fame;
  captain.fame = total;
  return { type: 'FameChanged', amount: changed, total };
}

/** Applies a single progression command within step. */
export function applyProgressionCommand(state: WorldState, command: Extract<Command,
  { type: 'ChooseNation' | 'ClaimTitle' | 'DonateToTreasury' }>, data: GameData): GameEvent | GameEvent[] {
  const captain = state.captains[state.playerCaptainId]!;
  const rules = data.balance.progression;
  const reject = (reason: RejectReason): GameEvent => ({ type: 'CommandRejected', command: command.type, reason });
  if (command.type === 'ChooseNation') {
    if (captain.nationId !== 'neutral') return reject('nation_already_chosen');
    if (!(command.nationId in rules.capitals)) return reject('invalid_nation');
    if (captain.location.kind !== 'port') return reject('not_in_port');
    const portId = captain.location.portId;
    if (data.ports.find((port) => port.id === portId)?.nation !== 'neutral')
      return reject('invalid_nation');
    captain.nationId = command.nationId;
    captain.modVersion += 1;
    return { type: 'NationChosen', nationId: command.nationId };
  }
  if (captain.location.kind !== 'port') return reject('not_in_port');
  const portId = captain.location.portId;
  const port = data.ports.find((item) => item.id === portId);
  if (!port) return reject('unknown_port');
  const access = portAccess(captain, port.nation, rules);
  if (access === 'closed') return reject('port_closed');
  if (access === 'limited') return reject('service_unavailable');
  if (command.type === 'ClaimTitle') {
    if (captain.nationId === 'neutral' || portId !== rules.capitals[captain.nationId]) return reject('wrong_capital');
    if (captain.titleLevel >= rules.stageMaxTitle) return reject('max_title');
    const level = captain.titleLevel + 1;
    if (captain.fame < rules.titles[level - 1]!) return reject('fame_too_low');
    const fee = rules.titleFeeFactor * level * level;
    if (captain.silver < fee) return reject('not_enough_silver');
    captain.silver -= fee;
    captain.titleLevel = level;
    captain.modVersion += 1;
    return { type: 'TitleClaimed', level, fee };
  }
  if (port.nation === 'neutral') return reject('invalid_nation');
  const week = Math.floor(gameTimeOf(state.tick).day / 7);
  const spent = captain.donationWeek === week ? captain.donationPoints : 0;
  if (spent + command.points > rules.donationWeeklyLimit) return reject('donation_limit');
  let cost = 0;
  for (let point = 1; point <= command.points; point++) {
    const friendship = Math.min(rules.friendshipMax, (captain.friendship[port.nation] ?? 0) + point);
    if (friendship === rules.friendshipMax && (captain.friendship[port.nation] ?? 0) + point > rules.friendshipMax)
      return reject('donation_limit');
    cost += rules.donationCost * (friendship > rules.donationHighFriendship ? rules.donationHighMultiplier : 1);
  }
  if (captain.silver < cost) return reject('not_enough_silver');
  captain.silver -= cost;
  captain.donationWeek = week;
  captain.donationPoints = spent + command.points;
  const changed = changeFriendship(captain, port.nation, command.points, rules);
  const donated: GameEvent = { type: 'TreasuryDonated', nationId: port.nation, points: command.points, cost };
  return changed ? [donated, changed] : donated;
}

/** Converts trade and quest events into persistent fame and friendship. */
export function awardProgressionEvent(data: GameData, captain: Captain,
  event: GameEvent, voyageIndex: number): GameEvent[] {
  const rules = data.balance.progression;
  const result: GameEvent[] = [];
  if (event.type === 'TradeExecuted') {
    const nation = data.ports.find((port) => port.id === event.portId)?.nation;
    if (nation && nation !== 'neutral') {
      const turnover = (captain.turnoverRemainder[nation] ?? 0) + event.total;
      const points = Math.floor(turnover / rules.friendshipPerTurnover);
      captain.turnoverRemainder[nation] = turnover % rules.friendshipPerTurnover;
      const changed = changeFriendship(captain, nation, points, rules);
      if (changed) result.push(changed);
    }
  }
  if (event.type === 'TradeProfit') {
    const voyage = captain.stats.voyages[voyageIndex];
    if (voyage?.toPortId === event.portId) {
      if (captain.tradeFameVoyageIndex !== voyageIndex) {
        captain.tradeFameVoyageIndex = voyageIndex;
        captain.tradeFameAwarded = 0;
      }
      const earned = Math.floor(Math.max(0, voyage.profit) / rules.famePerVoyageProfit);
      const newFame = Math.max(0, earned - captain.tradeFameAwarded);
      captain.tradeFameAwarded += newFame;
      const changed = changeFame(captain, newFame);
      if (changed) result.push(changed);
    }
  }
  if (event.type === 'QuestCompleted') {
    const fame = changeFame(captain, event.fame);
    if (fame) result.push(fame);
    if (event.nationId) {
      const friendship = changeFriendship(captain, event.nationId, event.friendship, rules);
      if (friendship) result.push(friendship);
    }
  }
  return result;
}
