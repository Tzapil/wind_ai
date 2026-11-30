import type { Balance, ShipDef } from './data/schemas.js';
import { isWater } from './nav/navgrid.js';
import { findRoute, hasLineOfSight } from './nav/pathfinding.js';
import type { GameData, GameEvent, ShipState, WorldState } from './types.js';
import { realDistance, scaleAt, type MapPoint } from './util/geo.js';
import { angleDifference, normalizeAngle } from './util/math.js';
import { pointOfSailMultiplier, windAt } from './wind.js';
import { resolveDesertion } from './provisions.js';
import { recordPriceNote } from './market.js';
import { actorForShip, playerShipId } from './actors.js';
import { statValue } from './modifiers.js';
import { portAccess } from './progression.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
export const REAL_KM_PER_KNOT_TICK = 0.07408;
const ARRIVAL_SPEED_ALLOWANCE = 1.5;
const SPEED_SNAP_KN = 0.01;

/** Returns the crew factor from the authored ship and balance curves. */
export function crewMultiplier(
  ship: ShipState,
  def: ShipDef,
  balance: Balance,
): number {
  if (ship.crew < def.crewMin) return balance.crewBelowMinFactor;
  return 1 - (1 - ship.crew / def.crewMax) ** balance.crewCurveExponent;
}

/** Returns the hold-load factor, including provisions and cargo. */
export function overloadMultiplier(
  ship: ShipState,
  def: ShipDef,
  balance: Balance,
  hold = def.hold,
): number {
  const cargo = ship.cargo.reduce((sum, lot) => sum + lot.qty, 0);
  const load = (cargo + ship.provisions) / hold;
  const { freeUntil, minFactor } = balance.overload;
  if (load <= freeUntil) return 1;
  return Math.max(
    minFactor,
    1 - ((load - freeUntil) / (1 - freeUntil)) * (1 - minFactor),
  );
}

/** Computes target speed in knots for the current heading and wind. */
export function targetSpeed(
  ship: ShipState,
  def: ShipDef,
  balance: Balance,
  windFromDeg: number,
  vmax = def.vmaxKn,
  hold = def.hold,
  beatingBonus = 0,
): number {
  if (ship.anchored || ship.aground) return 0;
  const theta = Math.abs(angleDifference(ship.heading, windFromDeg));
  return (
    vmax *
    (ship.sails / 2) *
    (pointOfSailMultiplier(theta, balance) + (theta <= 45 ? beatingBonus : 0)) *
    crewMultiplier(ship, def, balance) *
    overloadMultiplier(ship, def, balance, hold) *
    (0.4 + (0.6 * ship.sailHp) / def.sailHp) *
    (ship.provisions === 0 && ship.crew > 0 ? balance.starvingSpeedFactor : 1)
  );
}

function bearing(from: MapPoint, to: MapPoint): number {
  return normalizeAngle(Math.atan2(to.x - from.x, from.y - to.y) * RAD_TO_DEG);
}

function ahead(ship: ShipState, heading: number, realKm: number): MapPoint {
  const mapKm = realKm / scaleAt(ship.y);
  return {
    x: ship.x + Math.sin(heading * DEG_TO_RAD) * mapKm,
    y: ship.y - Math.cos(heading * DEG_TO_RAD) * mapKm,
  };
}

function crossTrackKm(start: MapPoint, end: MapPoint, ship: ShipState): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return 0;
  return (
    ((dx * (ship.y - start.y) - dy * (ship.x - start.x)) / length) *
    scaleAt(ship.y)
  );
}

function desiredHeading(
  ship: ShipState,
  windFrom: number,
  data: GameData,
  state: WorldState,
  captainId: string,
): number {
  const target = ship.route[0]!;
  const direct = bearing(ship, target);
  const { triggerDeg, tackDeg, coastLookaheadKm } =
    data.balance.tacking;
  const maxOffsetKm = statValue(state, data, captainId, 'nav.tackOffsetKm',
    data.balance.tacking.maxOffsetKm).value;
  if (Math.abs(angleDifference(windFrom, direct)) >= triggerDeg) {
    ship.tackSide = 0;
    return direct;
  }
  if (ship.tackSide === 0)
    ship.tackSide = angleDifference(windFrom, direct) < 0 ? -1 : 1;
  const start = ship.routeLegStart ?? { x: ship.x, y: ship.y };
  const offset = crossTrackKm(start, target, ship);
  const tack = normalizeAngle(windFrom + ship.tackSide * tackDeg);
  const lookahead = ahead(ship, tack, coastLookaheadKm);
  const coast = !hasLineOfSight(data.nav, ship, lookahead, 0);
  if (
    (ship.tackSide > 0 ? offset >= maxOffsetKm : offset <= -maxOffsetKm) ||
    coast
  ) {
    const other = normalizeAngle(windFrom - ship.tackSide * tackDeg);
    if (hasLineOfSight(data.nav, ship, ahead(ship, other, coastLookaheadKm), 0))
      ship.tackSide = ship.tackSide === 1 ? -1 : 1;
    else if (coast && hasLineOfSight(data.nav, ship, target, 0)) {
      ship.tackSide = 0;
      return direct;
    }
  }
  return normalizeAngle(windFrom + ship.tackSide * tackDeg);
}

function consumeWaypoint(ship: ShipState, data: GameData): boolean {
  const next = ship.route[0];
  if (!next) return false;
  const radius = Math.max(
    data.balance.waypointRadiusKm,
    ship.speedKn * REAL_KM_PER_KNOT_TICK * ARRIVAL_SPEED_ALLOWANCE,
  );
  if (realDistance(ship, next) > radius) return false;
  // Keep the corner waypoint until the following leg is clear of land.
  if (ship.route.length > 1 && !hasLineOfSight(data.nav, ship, ship.route[1]!, 0))
    return false;
  ship.route.shift();
  ship.routeLegStart = ship.route.length ? next : null;
  ship.tackSide = 0;
  if (ship.route.length === 0) {
    ship.routePortId = null;
    return true;
  }
  return false;
}

function enterPort(state: WorldState, data: GameData, shipId: string): GameEvent[] | null {
  const { captain, ship } = actorForShip(state, shipId);
  if (!ship.routePortId) return null;
  const port = data.ports.find((item) => item.id === ship.routePortId);
  if (
    !port ||
    realDistance(ship, port.anchorage) > data.balance.portEnterRadiusKm
  )
    return null;
  if (portAccess(captain, port.nation, data.balance.progression) === 'closed') {
    ship.route = [];
    ship.routePortId = null;
    ship.routeLegStart = null;
    return [{ type: 'PortDenied', portId: port.id }];
  }
  captain.location = { kind: 'port', portId: port.id };
  ship.x = port.anchorage.x;
  ship.y = port.anchorage.y;
  ship.speedKn = 0;
  ship.sails = 0;
  ship.anchored = true;
  ship.steer = 0;
  ship.route = [];
  ship.routePortId = null;
  ship.routeLegStart = null;
  ship.tackSide = 0;
  ship.aground = false;
  const desertion = resolveDesertion(state, data, shipId);
  ship.morale = data.balance.startMorale;
  const voyage = captain.stats.voyages.at(-1);
  if (voyage && voyage.endTick === null) {
    voyage.toPortId = port.id;
    voyage.endTick = state.tick;
  }
  recordPriceNote(state, data, port.id, shipId);
  return [...desertion, { type: 'PortEntered', portId: port.id }];
}

/** Advances heading, inertia, position, grounding, and route progress for one sea tick. */
export function advanceShip(state: WorldState, data: GameData, shipId: string = playerShipId(state)): GameEvent[] {
  const { captain, ship } = actorForShip(state, shipId);
  if (captain.location.kind !== 'sea') return [];
  const entered = enterPort(state, data, shipId);
  if (entered) return entered;
  const def = data.ships.find((item) => item.id === ship.typeId);
  if (!def) throw new RangeError(`Unknown ship type: ${ship.typeId}`);
  const events: GameEvent[] = [];
  if (ship.route.length && !hasLineOfSight(data.nav, ship, ship.route[0]!, 0)) {
    const detour = findRoute(data.nav, ship, ship.route[0]!);
    if (detour) {
      ship.route = [...detour.waypoints, ...ship.route.slice(1)];
      ship.routeLegStart = { x: ship.x, y: ship.y };
      ship.tackSide = 0;
    }
  }
  if (consumeWaypoint(ship, data)) events.push({ type: 'Arrived' });
  while (
    ship.route.length > 1 &&
    hasLineOfSight(data.nav, ship, ship.route[1]!, 0)
  ) {
    ship.route.shift();
    ship.routeLegStart = { x: ship.x, y: ship.y };
    ship.tackSide = 0;
  }
  const wind = windAt(state, data, ship.x, ship.y);
  if (ship.steer !== 0) {
    ship.heading = normalizeAngle(
      ship.heading + ship.steer * def.turnDegPerTick,
    );
  } else if (ship.route.length) {
    const desired = desiredHeading(ship, wind, data, state, captain.id);
    const turn = angleDifference(ship.heading, desired);
    ship.heading = normalizeAngle(
      ship.heading +
        Math.max(-def.turnDegPerTick, Math.min(def.turnDegPerTick, turn)),
    );
  }
  const wasAground = ship.aground;
  if (ship.aground) {
    const probe = ahead(
      ship,
      ship.heading,
      (data.nav.cellKm * scaleAt(ship.y)) / 2,
    );
    if (isWater(data.nav, probe.x, probe.y)) ship.aground = false;
  }
  const vmax = statValue(state, data, captain.id, 'ship.vmax', def.vmaxKn).value;
  const hold = statValue(state, data, captain.id, 'ship.hold', def.hold).value;
  const beatingBonus = statValue(state, data, captain.id, 'wind.beatingMul', 0).value;
  const goal = targetSpeed(ship, def, data.balance, wind, vmax, hold, beatingBonus);
  ship.speedKn += (goal - ship.speedKn) * data.balance.inertia;
  if (Math.abs(goal - ship.speedKn) < SPEED_SNAP_KN) ship.speedKn = goal;
  if (ship.anchored || ship.speedKn === 0) return events;
  const next = ahead(ship, ship.heading, ship.speedKn * REAL_KM_PER_KNOT_TICK);
  if (
    !isWater(data.nav, next.x, next.y) ||
    !hasLineOfSight(data.nav, ship, next, 0)
  ) {
    ship.speedKn = 0;
    if (ship.route.length && ship.steer === 0) {
      const waypoint = ship.route[0]!;
      if (!hasLineOfSight(data.nav, ship, waypoint, 0)) {
        const detour = findRoute(data.nav, ship, waypoint);
        if (detour) {
          ship.route = [...detour.waypoints, ...ship.route.slice(1)];
          ship.routeLegStart = { x: ship.x, y: ship.y };
          ship.tackSide = 0;
        }
      }
      return events;
    }
    if (!wasAground) events.push({ type: 'RanAground' });
    ship.aground = true;
    const waypoint = ship.route[0];
    if (waypoint && !hasLineOfSight(data.nav, ship, waypoint, 0)) {
      const detour = findRoute(data.nav, ship, waypoint);
      if (detour) {
        ship.route = [...detour.waypoints, ...ship.route.slice(1)];
        ship.routeLegStart = { x: ship.x, y: ship.y };
        ship.tackSide = 0;
      }
    }
    return events;
  }
  ship.x = next.x;
  ship.y = next.y;
  ship.aground = false;
  const enteredAfterMove = enterPort(state, data, shipId);
  if (enteredAfterMove) return [...events, ...enteredAfterMove];
  if (consumeWaypoint(ship, data)) events.push({ type: 'Arrived' });
  return events;
}
