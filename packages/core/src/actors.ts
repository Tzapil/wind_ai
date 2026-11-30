import type { Captain, PlayerState, Ship, ShipId, ShipNav, ShipState, Stats, WorldState } from './types.js';

export const PLAYER_CAPTAIN_ID = 'cap_1';
export const PLAYER_SHIP_ID = 'ship_1';

export function navFromShip(ship: ShipState): ShipNav {
  return {
    x: ship.x, y: ship.y, heading: ship.heading, speedKn: ship.speedKn,
    sails: ship.sails, anchored: ship.anchored, steer: ship.steer,
    route: ship.route, routePortId: ship.routePortId,
    routeLegStart: ship.routeLegStart, tackSide: ship.tackSide,
    aground: ship.aground,
  };
}

/** Builds stable actor identities from the prototype's single player. */
export function promotePlayer(
  player: PlayerState,
  stats: Stats,
  nationId: string,
): { captain: Captain; ship: Ship } {
  const captain: Captain = {
    id: PLAYER_CAPTAIN_ID,
    kind: 'player',
    nameKey: null,
    name: player.name,
    portrait: null,
    nationId,
    silver: player.silver,
    shipId: PLAYER_SHIP_ID,
    skills: {},
    sailedKm: 0,
    abilities: [],
    abilityPoints: 0,
    fame: 0,
    infamy: 0,
    pirateFame: 0,
    titleLevel: 1,
    friendship: {},
    turnoverRemainder: {},
    tradeFameVoyageIndex: -1,
    tradeFameAwarded: 0,
    donationWeek: -1,
    donationPoints: 0,
    health: 100,
    energy: 100,
    equipment: {},
    inventory: [],
    location: player.location,
    notes: player.notes,
    stats,
    modVersion: 0,
  };
  const ship: Ship = {
    ...player.ship,
    id: PLAYER_SHIP_ID,
    name: '',
    xp: { maneuverability: 0, armament: 0, construction: 0 },
    ownerId: PLAYER_CAPTAIN_ID,
    refitLevel: 0,
    nav: navFromShip(player.ship),
    slots: {},
    ammo: {},
    combatZoneId: null,
    timeScale: 1,
    paint: null,
    modVersion: 0,
  };
  return { captain, ship };
}

/** Returns the ship named by a captain, whether player or NPC. */
export function shipOf(state: WorldState, shipId: ShipId): Ship {
  const ship = state.ships[shipId];
  if (!ship) throw new RangeError(`Unknown ship: ${shipId}`);
  return ship;
}

export function actorForShip(
  state: WorldState,
  shipId: ShipId,
): { captain: Captain; ship: Ship } {
  const ship = shipOf(state, shipId);
  const captain = state.captains[ship.ownerId];
  if (!captain || captain.shipId !== shipId)
    throw new RangeError(`Ship owner mismatch: ${shipId}`);
  return { captain, ship };
}

export function playerShipId(state: WorldState): ShipId {
  const shipId = state.captains[state.playerCaptainId]?.shipId;
  if (!shipId) throw new RangeError('Player captain has no ship');
  return shipId;
}

function legacyShip(ship: Ship): PlayerState['ship'] {
  return {
    typeId: ship.typeId, x: ship.x, y: ship.y,
    heading: ship.heading, speedKn: ship.speedKn,
    sails: ship.sails, anchored: ship.anchored, steer: ship.steer,
    route: ship.route, routePortId: ship.routePortId,
    routeLegStart: ship.routeLegStart, tackSide: ship.tackSide,
    aground: ship.aground, crew: ship.crew, morale: ship.morale,
    provisions: ship.provisions, provisionAcc: ship.provisionAcc,
    provisionsExhausted: ship.provisionsExhausted,
    starvingDays: ship.starvingDays, cargo: ship.cargo,
    hull: ship.hull, sailHp: ship.sailHp,
  };
}

/** Keeps the prototype view used by existing clients in sync with the actor records. */
export function syncPlayerView(state: WorldState, direction: 'toActors' | 'fromActors'): void {
  const captain = state.captains[state.playerCaptainId];
  if (!captain || !captain.shipId) throw new RangeError('Player captain has no ship');
  const ship = shipOf(state, captain.shipId);
  if (direction === 'toActors') {
    captain.name = state.player.name;
    captain.silver = state.player.silver;
    captain.location = state.player.location;
    captain.notes = state.player.notes;
    Object.assign(ship, state.player.ship);
    ship.nav = navFromShip(ship);
    captain.stats = state.stats;
  } else {
    state.player.name = captain.name;
    state.player.silver = captain.silver;
    state.player.location = captain.location;
    state.player.notes = captain.notes;
    ship.nav = navFromShip(ship);
    Object.assign(state.player.ship, legacyShip(ship));
    state.stats = captain.stats;
  }
}
