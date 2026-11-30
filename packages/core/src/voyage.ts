import { crewMultiplier, overloadMultiplier } from './movement.js';
import { findRoute } from './nav/pathfinding.js';
import type { GameData, VoyageEstimate, WorldState } from './types.js';
import { realDistance, type MapPoint } from './util/geo.js';
import { angleDifference, normalizeAngle } from './util/math.js';
import { pointOfSailMultiplier, windAt } from './wind.js';
import { actorForShip } from './actors.js';
import { statValue } from './modifiers.js';

const SEGMENT_KM = 50;
const KM_PER_KNOT_DAY = 44.448;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Estimates a port-to-port voyage at the current wind and ship load. */
export function estimateVoyage(
  state: WorldState,
  data: GameData,
  portId: string,
  shipId?: string,
): VoyageEstimate {
  const unavailable = {
    reachable: false,
    distanceKm: 0,
    days: 0,
    provisionsNeeded: 0,
  };
  const actor = shipId ? actorForShip(state, shipId) : null;
  const location = actor?.captain.location ?? state.player.location;
  if (location.kind !== 'port' || location.portId === portId)
    return unavailable;
  const origin = data.ports.find((port) => port.id === location.portId);
  const destination = data.ports.find((port) => port.id === portId);
  const ship = actor?.ship ?? state.player.ship;
  const captainId = actor?.captain.id ?? state.playerCaptainId;
  const def = data.ships.find((item) => item.id === ship.typeId);
  if (!origin || !destination || !def) return unavailable;

  const route = findRoute(data.nav, origin.anchorage, destination.anchorage);
  if (!route) return unavailable;
  const baseSpeed =
    statValue(state, data, captainId, 'ship.vmax', def.vmaxKn).value *
    crewMultiplier(ship, def, data.balance) *
    overloadMultiplier(ship, def, data.balance,
      statValue(state, data, captainId, 'ship.hold', def.hold).value);
  let days = 0;
  let previous: MapPoint = origin.anchorage;
  for (const waypoint of route.waypoints) {
    const legKm = realDistance(previous, waypoint);
    const parts = Math.ceil(legKm / SEGMENT_KM);
    const heading = normalizeAngle(
      Math.atan2(waypoint.x - previous.x, previous.y - waypoint.y) * RAD_TO_DEG,
    );
    for (let index = 0; index < parts; index += 1) {
      const fraction = (index + 0.5) / parts;
      const x = previous.x + (waypoint.x - previous.x) * fraction;
      const y = previous.y + (waypoint.y - previous.y) * fraction;
      const theta = Math.abs(
        angleDifference(heading, windAt(state, data, x, y)),
      );
      const windFactor =
        theta <= data.balance.tacking.triggerDeg
          ? pointOfSailMultiplier(data.balance.tacking.tackDeg, data.balance) *
            Math.cos(data.balance.tacking.tackDeg * DEG_TO_RAD)
          : pointOfSailMultiplier(theta, data.balance);
      days += legKm / parts / (baseSpeed * windFactor * KM_PER_KNOT_DAY);
    }
    previous = waypoint;
  }
  return {
    reachable: true,
    distanceKm: route.distanceKm,
    days,
    provisionsNeeded: Math.ceil(
      (days * ship.crew * (1 + data.balance.voyageProvisionReserve) *
        statValue(state, data, captainId, 'provisions.consumption', 1).value) / 10,
    ),
  };
}
