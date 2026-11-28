import type { PlayerState, ShipState, WorldState } from './types.js';

export type LegacyWorldState = Omit<WorldState, 'schemaVersion' | 'player'> & {
  schemaVersion: 1;
  player: Omit<PlayerState, 'ship'> & {
    ship: Omit<ShipState, 'routeLegStart' | 'tackSide'>;
  };
};

/** Upgrades a pre-movement world without mutating the loaded state. */
export function upgradeWorldState(
  state: LegacyWorldState | WorldState,
): WorldState {
  if (state.schemaVersion === 2) return state;
  const ship = state.player.ship;
  return {
    ...state,
    schemaVersion: 2,
    player: {
      ...state.player,
      ship: {
        ...ship,
        routeLegStart: ship.route.length ? { x: ship.x, y: ship.y } : null,
        tackSide: 0,
      },
    },
  };
}
