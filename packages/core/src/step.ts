import { z } from 'zod';
import type {
  Command,
  GameData,
  GameEvent,
  RejectReason,
  WorldState,
} from './types.js';
import { TICKS_PER_DAY, gameTimeOf } from './time.js';
import { advanceWind, changeDailyWind } from './wind.js';
import { findRoute } from './nav/pathfinding.js';
import { advanceShip, REAL_KM_PER_KNOT_TICK } from './movement.js';
import { advanceMarkets, recordPriceNote } from './market.js';
import { applyTrade } from './trading.js';
import {
  advanceProvisions,
  advanceStarvation,
  applyPortCommand,
} from './provisions.js';
import { actorForShip, navFromShip, playerShipId, syncPlayerView } from './actors.js';
import { setDebugModifier } from './modifiers.js';
import { applySkillCommand, awardEventXp } from './skills.js';
import { applyProgressionCommand, awardProgressionEvent, portAccess } from './progression.js';
import { realDistance } from './util/geo.js';
import { TICKS_PER_HOUR } from './time.js';
import { applyShipCommand, awardShipXp } from './shipyard.js';
import { advanceFarAgents, advanceNearAgents, decayTraffic, reconcileAgentLod, reconcileTraderPopulation, spatialCell } from './agents.js';

const id = z.string().min(1);
const qty = z.number().int().positive();
/** Validates commands crossing the worker message boundary. */
export const commandSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('SetCourseToPoint'),
    x: z.number().finite(),
    y: z.number().finite(),
  }),
  z.strictObject({ type: z.literal('SetCourseToPort'), portId: id }),
  z.strictObject({ type: z.literal('ClearCourse') }),
  z.strictObject({
    type: z.literal('SetSails'),
    level: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  }),
  z.strictObject({
    type: z.literal('Steer'),
    dir: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  }),
  z.strictObject({ type: z.literal('ToggleAnchor') }),
  z.strictObject({ type: z.literal('LeavePort') }),
  z.strictObject({ type: z.literal('BuyGoods'), goodId: id, qty }),
  z.strictObject({ type: z.literal('SellGoods'), goodId: id, qty }),
  z.strictObject({ type: z.literal('HireCrew'), count: qty }),
  z.strictObject({ type: z.literal('DismissCrew'), count: qty }),
  z.strictObject({ type: z.literal('BuyProvisions'), qty }),
  z.strictObject({ type: z.literal('SellProvisions'), qty }),
  z.strictObject({ type: z.literal('BuyAbility'), abilityId: id }),
  z.strictObject({ type: z.literal('BecomeMaster'), skillId: id }),
  z.strictObject({ type: z.literal('RenounceMaster'), skillId: id }),
  z.strictObject({ type: z.literal('ChooseNation'), nationId: id }),
  z.strictObject({ type: z.literal('ClaimTitle') }),
  z.strictObject({ type: z.literal('DonateToTreasury'), points: qty }),
  z.strictObject({ type: z.literal('BuyShip'), shipTypeId: id, name: z.string().trim().min(1).max(60) }),
  z.strictObject({ type: z.literal('RenameShip'), name: z.string().trim().min(1).max(60) }),
  z.strictObject({ type: z.literal('DevTeleport'), portId: id }),
  z.strictObject({
    type: z.literal('DevAddSilver'),
    amount: z.number().int().positive(),
  }),
  z.strictObject({
    type: z.literal('DevSetWind'),
    regionId: id,
    fromDeg: z.number().finite().min(0).lt(360),
  }),
  z.strictObject({ type: z.literal('DevSetSpeedBonus'), enabled: z.boolean() }),
]);

function rejection(command: Command, reason: RejectReason): GameEvent {
  return { type: 'CommandRejected', command: command.type, reason };
}

function applyCommand(
  state: WorldState,
  command: Command,
  data: GameData,
): GameEvent | GameEvent[] | undefined {
  if (!commandSchema.safeParse(command).success) {
    if (
      ('qty' in command && !qty.safeParse(command.qty).success) ||
      ('count' in command && !qty.safeParse(command.count).success)
    ) {
      return rejection(command, 'invalid_qty');
    }
    return rejection(command, 'invalid_command');
  }
  const shipId = playerShipId(state);
  const { captain, ship } = actorForShip(state, shipId);
  switch (command.type) {
    case 'SetCourseToPoint':
    case 'SetCourseToPort': {
      const port =
        command.type === 'SetCourseToPort'
          ? data.ports.find((item) => item.id === command.portId)
          : undefined;
      if (command.type === 'SetCourseToPort' && !port)
        return rejection(command, 'unknown_port');
      if (port && portAccess(captain, port.nation, data.balance.progression) === 'closed')
        return rejection(command, 'port_closed');
      if (captain.location.kind === 'port')
        return rejection(command, 'in_port');
      const destination =
        port?.anchorage ??
        (command.type === 'SetCourseToPoint'
          ? { x: command.x, y: command.y }
          : null);
      if (!destination) return rejection(command, 'unreachable');
      const route = findRoute(data.nav, { x: ship.x, y: ship.y }, destination);
      if (!route) return { type: 'CourseUnreachable' };
      ship.route = route.waypoints;
      ship.routePortId = port?.id ?? null;
      ship.routeLegStart = { x: ship.x, y: ship.y };
      ship.tackSide = 0;
      return {
        type: 'CourseSet',
        waypoints: route.waypoints.length,
        distanceKm: route.distanceKm,
      };
    }
    case 'ClearCourse':
      if (captain.location.kind === 'port')
        return rejection(command, 'in_port');
      ship.route = [];
      ship.routePortId = null;
      ship.routeLegStart = null;
      ship.tackSide = 0;
      return;
    case 'SetSails':
      if (captain.location.kind === 'port')
        return rejection(command, 'in_port');
      ship.sails = command.level;
      return;
    case 'Steer':
      if (captain.location.kind === 'port')
        return rejection(command, 'in_port');
      ship.steer = command.dir;
      if (command.dir !== 0) {
        ship.route = [];
        ship.routePortId = null;
        ship.routeLegStart = null;
        ship.tackSide = 0;
      }
      return;
    case 'ToggleAnchor':
      if (captain.location.kind === 'port')
        return rejection(command, 'in_port');
      ship.anchored = !ship.anchored;
      return;
    case 'LeavePort': {
      if (captain.location.kind !== 'port')
        return rejection(command, 'not_in_port');
      const portId = captain.location.portId;
      const port = data.ports.find((item) => item.id === portId);
      if (!port) return rejection(command, 'unknown_port');
      captain.location = { kind: 'sea' };
      ship.x = port.anchorage.x;
      ship.y = port.anchorage.y;
      ship.heading = port.exitHeading;
      ship.speedKn = 0;
      ship.sails = 0;
      ship.anchored = false;
      ship.steer = 0;
      ship.route = [];
      ship.routePortId = null;
      ship.routeLegStart = null;
      ship.tackSide = 0;
      ship.aground = false;
      captain.stats.voyages.push({
        fromPortId: portId,
        toPortId: null,
        startTick: state.tick,
        endTick: null,
        profit: 0,
      });
      return { type: 'PortLeft', portId };
    }
    case 'HireCrew':
    case 'DismissCrew':
    case 'BuyProvisions':
    case 'SellProvisions':
      return applyPortCommand(state, command, data, shipId);
    case 'BuyAbility':
    case 'BecomeMaster':
    case 'RenounceMaster':
      return applySkillCommand(state, command, data);
    case 'ChooseNation':
    case 'ClaimTitle':
    case 'DonateToTreasury':
      return applyProgressionCommand(state, command, data);
    case 'BuyShip':
    case 'RenameShip':
      return applyShipCommand(state, command, data);
    case 'DevTeleport': {
      const port = data.ports.find((item) => item.id === command.portId);
      if (!port) return rejection(command, 'unknown_port');
      captain.location = { kind: 'port', portId: port.id };
      Object.assign(ship, {
        x: port.anchorage.x,
        y: port.anchorage.y,
        heading: port.exitHeading,
        speedKn: 0,
        sails: 0,
        anchored: true,
        steer: 0,
        route: [],
        routePortId: null,
        routeLegStart: null,
        tackSide: 0,
        aground: false,
      });
      recordPriceNote(state, data, port.id, shipId);
      return { type: 'PortEntered', portId: port.id };
    }
    case 'BuyGoods':
    case 'SellGoods':
      if (!data.goods.some((good) => good.id === command.goodId))
        return rejection(command, 'unknown_good');
      return applyTrade(state, command, data, shipId);
    case 'DevSetWind': {
      const region = state.wind.regions[command.regionId];
      if (!region) return rejection(command, 'invalid_command');
      region.fromDeg = command.fromDeg;
      region.targetFromDeg = command.fromDeg;
      region.transitionLeft = 0;
      return { type: 'WindChanged', regionId: command.regionId, fromDeg: command.fromDeg };
    }
    case 'DevAddSilver':
      if (!Number.isSafeInteger(captain.silver + command.amount))
        return rejection(command, 'invalid_qty');
      captain.silver += command.amount;
      return;
    case 'DevSetSpeedBonus':
      setDebugModifier(state, captain.id, command.enabled ? {
        source: { kind: 'debug', id: 'speed-20' },
        stat: 'ship.vmax', op: 'mul', value: 0.2,
      } : null);
      return;
    default:
      break;
  }
  return rejection(command, 'not_implemented');
}

/** Applies one simulation tick and returns events in command order. */
export function step(
  state: WorldState,
  commands: readonly Command[],
  data: GameData,
): GameEvent[] {
  syncPlayerView(state, 'toActors');
  const captain = state.captains[state.playerCaptainId]!;
  const events: GameEvent[] = [];
  // 1. Commands, including validation and rejection.
  for (const command of commands) {
    const event = applyCommand(state, command, data);
    if (Array.isArray(event)) events.push(...event);
    else if (event) events.push(event);
  }
  const shipId = playerShipId(state);
  // 2. Time and daily systems.
  state.tick += 1;
  if (state.tick % TICKS_PER_DAY === 0) {
    const day = gameTimeOf(state.tick).day;
    events.push({ type: 'DayStarted', day });
    advanceMarkets(state, data);
    for (const id of Object.keys(state.ships).sort())
      advanceStarvation(state, data, id);
    changeDailyWind(state, data, day);
    if (state.schemaVersion >= 9) reconcileTraderPopulation(state, data);
    if (state.schemaVersion >= 10) decayTraffic(state);
  }
  // 3. Wind transitions.
  events.push(...advanceWind(state));
  // 4. Navigation.
  if (state.schemaVersion >= 11) reconcileAgentLod(state, data);
  const farShipIds = new Set(state.schemaVersion >= 9
    ? Object.values(state.agents).filter((agent) => agent.lod === 'far').map((agent) => agent.shipId)
    : []);
  const nearShipIds = new Set(state.schemaVersion >= 11
    ? Object.values(state.agents).filter((agent) => agent.lod === 'near').map((agent) => agent.shipId)
    : []);
  for (const id of Object.keys(state.ships).sort()) {
    if (farShipIds.has(id)) continue;
    const vessel = state.ships[id]!;
    const before = { x: vessel.x, y: vessel.y, speedKn: vessel.speedKn };
    const previousCell = nearShipIds.has(id) ? spatialCell(before) : null;
    const shipEvents = advanceShip(state, data, id);
    if (previousCell) {
      const cell = spatialCell(vessel);
      if (cell !== previousCell)
        state.traffic[cell] = (state.traffic[cell] ?? 0) + 1;
    }
    const distanceKm = Math.min(realDistance(before, vessel),
      Math.max(before.speedKn, vessel.speedKn) * REAL_KM_PER_KNOT_TICK);
    if (distanceKm > 0) state.captains[vessel.ownerId]!.sailedKm += distanceKm;
    if (id === shipId) events.push(...shipEvents);
    else vessel.nav = navFromShip(vessel);
  }
  if (state.schemaVersion >= 11) advanceNearAgents(state, data);
  if (state.schemaVersion >= 9) advanceFarAgents(state, data);
  if (state.tick % TICKS_PER_HOUR === 0) {
    for (const id of Object.keys(state.captains).sort()) {
      const sailor = state.captains[id]!;
      if (sailor.location.kind !== 'sea' && sailor.sailedKm < 1) continue;
      const km = Math.floor(sailor.sailedKm);
      sailor.sailedKm -= km;
      const distance: GameEvent = { type: 'DistanceSailed', km, inStorm: false };
      if (id === state.playerCaptainId) events.push(distance);
      else awardEventXp(state, data, sailor, distance);
    }
  }
  // 5. Provision consumption.
  for (const id of Object.keys(state.ships).sort()) {
    if (farShipIds.has(id)) continue;
    const provisionEvents = advanceProvisions(state, data, 1, id);
    if (id === shipId) events.push(...provisionEvents);
  }
  // 6. Statistics. The event log belongs to ClientStore (T-41).
  // Sales at a destination belong to the completed voyage until the next PortLeft.
  const departures = events.filter((event) => event.type === 'PortLeft').length;
  let voyageIndex = captain.stats.voyages.length - departures - 1;
  const skillEvents: GameEvent[] = [];
  const progressionEvents: GameEvent[] = [];
  for (const event of events) {
    skillEvents.push(...awardEventXp(state, data, captain, event));
    awardShipXp(state.ships[shipId]!, data, event);
    if (event.type === 'PortLeft') voyageIndex += 1;
    if (event.type === 'TradeExecuted') captain.stats.tradesCount += 1;
    if (event.type === 'TradeProfit') {
      captain.stats.totalProfit += event.profit;
      const voyage = captain.stats.voyages[voyageIndex];
      if (voyage?.endTick !== null && voyage?.toPortId === event.portId)
        voyage.profit += event.profit;
    }
    progressionEvents.push(...awardProgressionEvent(data, captain, event, voyageIndex));
  }
  events.push(...skillEvents, ...progressionEvents);
  if (events.some((event) => event.type === 'FriendshipChanged') && captain.location.kind === 'port')
    recordPriceNote(state, data, captain.location.portId);
  syncPlayerView(state, 'fromActors');
  return events;
}
