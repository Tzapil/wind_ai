import type { PlayerState, ShipState, WorldState } from './types.js';
import { PLAYER_CAPTAIN_ID, PLAYER_SHIP_ID, promotePlayer, syncPlayerView } from './actors.js';

type PreviousShipState = Omit<ShipState, 'provisionsExhausted'>;

export type PreviousWorldState = Omit<
  WorldState,
  'schemaVersion' | 'player' | 'captains' | 'ships' | 'playerCaptainId' | 'nextId'
> & {
  schemaVersion: 2;
  player: Omit<PlayerState, 'ship'> & { ship: PreviousShipState };
};

export type LegacyWorldState = Omit<
  PreviousWorldState,
  'schemaVersion' | 'player'
> & {
  schemaVersion: 1;
  player: Omit<PlayerState, 'ship'> & {
    ship: Omit<PreviousShipState, 'routeLegStart' | 'tackSide'>;
  };
};

export type PrototypeWorldState = Omit<PreviousWorldState, 'schemaVersion' | 'player'> & {
  schemaVersion: 3;
  player: PlayerState;
};

/** Upgrades prototype worlds without mutating the loaded state. */
export function upgradeWorldState(
  state: LegacyWorldState | PreviousWorldState | PrototypeWorldState | WorldState,
): WorldState {
  if (state.schemaVersion === 4) return state;
  let prototype: PrototypeWorldState;
  if (state.schemaVersion === 3) {
    prototype = state;
  } else {
    let movedShip: PreviousShipState;
    if (state.schemaVersion === 1) {
    const ship = state.player.ship;
    movedShip = {
      ...ship,
      routeLegStart: ship.route.length ? { x: ship.x, y: ship.y } : null,
      tackSide: 0,
    };
    } else {
      movedShip = state.player.ship;
    }
    prototype = {
      ...state,
      schemaVersion: 3,
      player: {
        ...state.player,
        ship: { ...movedShip, provisionsExhausted: false },
      },
    };
  }
  const { captain, ship } = promotePlayer(prototype.player, prototype.stats, 'neutral');
  const upgraded: WorldState = {
    ...prototype,
    schemaVersion: 4,
    captains: { [PLAYER_CAPTAIN_ID]: captain },
    ships: { [PLAYER_SHIP_ID]: ship },
    playerCaptainId: PLAYER_CAPTAIN_ID,
    nextId: 2,
  };
  syncPlayerView(upgraded, 'fromActors');
  return upgraded;
}
