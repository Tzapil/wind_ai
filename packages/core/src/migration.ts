import type { PlayerState, ShipState, WorldState } from './types.js';
import { PLAYER_CAPTAIN_ID, PLAYER_SHIP_ID, promotePlayer, syncPlayerView } from './actors.js';

type PreviousShipState = Omit<ShipState, 'provisionsExhausted'>;

export type PreviousWorldState = Omit<
  WorldState,
  'schemaVersion' | 'player' | 'captains' | 'ships' | 'playerCaptainId' | 'nextId' | 'agents' | 'traffic' | 'rng'
> & {
  schemaVersion: 2;
  rng: Omit<WorldState['rng'], 'agents'>;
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

export type ActorWorldState = Omit<WorldState, 'schemaVersion' | 'captains' | 'ships' | 'agents' | 'traffic' | 'rng'> & {
  schemaVersion: 4;
  rng: Omit<WorldState['rng'], 'agents'>;
  ships: Record<string, Omit<WorldState['ships'][string], 'name' | 'xp'> | WorldState['ships'][string]>;
  captains: Record<string, Omit<WorldState['captains'][string],
    'sailedKm' | 'skills' | 'turnoverRemainder' | 'tradeFameVoyageIndex' | 'tradeFameAwarded' | 'donationWeek' | 'donationPoints'> & {
    skills: Record<string, { level: number; xp: number; master: boolean }>;
  }>;
};

export type SkillWorldState = Omit<WorldState, 'schemaVersion' | 'captains' | 'ships' | 'agents' | 'traffic' | 'rng'> & {
  schemaVersion: 5;
  rng: Omit<WorldState['rng'], 'agents'>;
  ships: Record<string, Omit<WorldState['ships'][string], 'name' | 'xp'> | WorldState['ships'][string]>;
  captains: Record<string, Omit<WorldState['captains'][string],
    'turnoverRemainder' | 'tradeFameVoyageIndex' | 'tradeFameAwarded' | 'donationWeek' | 'donationPoints'>>;
};

/** Upgrades prototype worlds without mutating the loaded state. */
export function upgradeWorldState(
  state: LegacyWorldState | PreviousWorldState | PrototypeWorldState | ActorWorldState | SkillWorldState | WorldState,
): WorldState {
  if (state.schemaVersion === 6 || state.schemaVersion === 7) return state;
  if (state.schemaVersion === 5) return {
    ...state,
    schemaVersion: 6,
    ships: Object.fromEntries(Object.entries(state.ships).map(([id, ship]) => [id, {
      ...ship,
      name: 'name' in ship ? ship.name : '',
      xp: 'xp' in ship ? ship.xp : { maneuverability: 0, armament: 0, construction: 0 },
    }])),
    captains: Object.fromEntries(Object.entries(state.captains).map(([id, captain]) => [id, {
      ...captain,
      titleLevel: Math.max(1, captain.titleLevel),
      turnoverRemainder: {},
      tradeFameVoyageIndex: -1,
      tradeFameAwarded: 0,
      donationWeek: -1,
      donationPoints: 0,
    }])),
  } as WorldState;
  if (state.schemaVersion === 4) return upgradeWorldState({
    ...state,
    schemaVersion: 5,
    captains: Object.fromEntries(Object.entries(state.captains).map(([id, captain]) => [id, {
      ...captain,
      skills: {
        ...(captain.kind === 'player' ? Object.fromEntries(
          ['navigation', 'trading', 'gunnery', 'boarding']
            .map((skill) => [skill, { level: 1, xp: 0, master: false, maxLevel: 1 }]),
        ) : {}),
        ...Object.fromEntries(Object.entries(captain.skills)
          .map(([skill, progress]) => [skill, { ...progress, maxLevel: progress.level }])),
      },
      sailedKm: 0,
    }])),
  });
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
  const upgraded: ActorWorldState = {
    ...prototype,
    schemaVersion: 4,
    captains: { [PLAYER_CAPTAIN_ID]: captain },
    ships: { [PLAYER_SHIP_ID]: ship },
    playerCaptainId: PLAYER_CAPTAIN_ID,
    nextId: 2,
  };
  const result = upgradeWorldState(upgraded);
  syncPlayerView(result, 'fromActors');
  return result;
}
