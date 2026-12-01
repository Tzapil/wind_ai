import type { GameData, WorldState } from './types.js';
import { int, seedStream, uniform } from './util/rng.js';
import { START_TICK } from './time.js';
import { recordPriceNote } from './market.js';
import { PLAYER_CAPTAIN_ID, PLAYER_SHIP_ID, promotePlayer, syncPlayerView } from './actors.js';
import { initialSkills } from './skills.js';
import { reconcileTraderPopulation } from './agents.js';

/** Creates the initial, serializable world from static data and a seed. */
export function createWorld(
  data: GameData,
  opts: { seed: number; playerName: string; shipName?: string | undefined },
): WorldState {
  if (!Number.isSafeInteger(opts.seed))
    throw new RangeError('Seed must be a safe integer');
  if (!opts.playerName.trim())
    throw new RangeError('Player name must not be empty');
  const startPort = data.ports.find(
    (port) => port.id === data.balance.startPortId,
  );
  const ship = data.ships[0];
  if (!startPort || !ship)
    throw new RangeError('Starting port and ship must exist');

  const rng = {
    wind: seedStream(opts.seed, 'wind'),
    market: seedStream(opts.seed, 'market'),
    misc: seedStream(opts.seed, 'misc'),
    agents: seedStream(opts.seed, 'agents'),
  };
  const regions: WorldState['wind']['regions'] = {};
  for (const region of data.wind.regions) {
    regions[region.id] = {
      fromDeg: region.prevailingFromDeg,
      targetFromDeg: region.prevailingFromDeg,
      transitionLeft: 0,
      nextChangeDay: int(rng.wind, ...data.wind.changeEveryDays),
    };
  }

  const ports: WorldState['ports'] = {};
  for (const port of data.ports) {
    const market: WorldState['ports'][string]['market'] = {};
    for (const good of data.goods) {
      const target = port.market[good.id]?.target;
      if (target === undefined)
        throw new RangeError(`Missing market data for ${port.id}/${good.id}`);
      market[good.id] = {
        stock: Math.round(
          target * uniform(rng.market, ...data.balance.initialStockSpread),
        ),
        target,
        history: [],
      };
    }
    ports[port.id] = { market };
  }

  const state: WorldState = {
    schemaVersion: 11,
    seed: opts.seed,
    tick: START_TICK,
    rng,
    wind: { regions },
    ports,
    player: {
      name: opts.playerName,
      silver: data.balance.startSilver,
      location: { kind: 'port', portId: startPort.id },
      ship: {
        typeId: ship.id,
        x: startPort.anchorage.x,
        y: startPort.anchorage.y,
        heading: startPort.exitHeading,
        speedKn: 0,
        sails: 0,
        anchored: true,
        steer: 0,
        route: [],
        routePortId: null,
        routeLegStart: null,
        tackSide: 0,
        aground: false,
        crew: data.balance.startCrew,
        morale: data.balance.startMorale,
        provisions: data.balance.startProvisions,
        provisionAcc: 0,
        provisionsExhausted: false,
        starvingDays: 0,
        cargo: [],
        hull: ship.hull,
        sailHp: ship.sailHp,
      },
      notes: {},
    },
    captains: {},
    ships: {},
    agents: {},
    traffic: {},
    playerCaptainId: PLAYER_CAPTAIN_ID,
    nextId: 2,
    goals: { pinnaceSavingsReached: false },
    stats: { voyages: [], totalProfit: 0, tradesCount: 0 },
  };
  const actors = promotePlayer(state.player, state.stats, startPort.nation);
  actors.ship.name = opts.shipName?.trim() ?? '';
  state.captains[PLAYER_CAPTAIN_ID] = actors.captain;
  state.captains[PLAYER_CAPTAIN_ID]!.skills = initialSkills(data.skills ?? []);
  state.ships[PLAYER_SHIP_ID] = actors.ship;
  syncPlayerView(state, 'fromActors');
  recordPriceNote(state, data, startPort.id);
  reconcileTraderPopulation(state, data);
  return state;
}
