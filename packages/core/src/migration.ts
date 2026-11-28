import type { PlayerState, ShipState, WorldState } from './types.js';

type PreviousShipState = Omit<ShipState, 'provisionsExhausted'>;

export type PreviousWorldState = Omit<
  WorldState,
  'schemaVersion' | 'player'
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

/** Upgrades version 1 or 2 worlds without mutating the loaded state. */
export function upgradeWorldState(
  state: LegacyWorldState | PreviousWorldState | WorldState,
): WorldState {
  if (state.schemaVersion === 3) return state;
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
  return {
    ...state,
    schemaVersion: 3,
    player: {
      ...state.player,
      ship: { ...movedShip, provisionsExhausted: false },
    },
  };
}
