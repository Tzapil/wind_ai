import type { Agent, GameData, WorldState } from './types.js';
import { promotePlayer } from './actors.js';
import { initialSkills } from './skills.js';
import { int } from './util/rng.js';
import { realDistance } from './util/geo.js';

const MAX_FAR_AGENTS = 350;
const FAR_DISTANCE_KM = 180;

function spawnTrader(state: WorldState, data: GameData, portId: string): void {
  const population = data.population;
  const port = data.ports.find((entry) => entry.id === portId);
  if (!population || !port) return;
  const number = state.nextId++;
  const id = `agent_${number}`;
  const captainId = `cap_${number}`;
  const shipId = `ship_${number}`;
  const { given, family } = population.names;
  const name = `${given[int(state.rng.agents, 0, given.length - 1)]} ${family[int(state.rng.agents, 0, family.length - 1)]}`;
  const player = {
    ...state.player,
    name,
    silver: data.balance.startSilver,
    location: { kind: 'port' as const, portId },
    ship: {
      ...state.player.ship,
      typeId: data.ships[0]!.id,
      x: port.anchorage.x, y: port.anchorage.y,
      heading: port.exitHeading, speedKn: 0,
      sails: 0 as const, anchored: true, steer: 0 as const,
      route: [], routePortId: null, routeLegStart: null, tackSide: 0 as const,
      aground: false, crew: data.balance.startCrew,
      morale: data.balance.startMorale, provisions: data.balance.startProvisions,
      provisionAcc: 0, provisionsExhausted: false, starvingDays: 0,
      cargo: [], hull: data.ships[0]!.hull, sailHp: data.ships[0]!.sailHp,
    },
    notes: {},
  };
  const { captain, ship } = promotePlayer(player, { voyages: [], totalProfit: 0, tradesCount: 0 }, port.nation);
  captain.id = captainId;
  captain.kind = 'generic';
  captain.shipId = shipId;
  captain.skills = initialSkills(data.skills ?? []);
  ship.id = shipId;
  ship.ownerId = captainId;
  ship.name = '';
  state.captains[captainId] = captain;
  state.ships[shipId] = ship;
  const agent: Agent = {
    id, role: 'trader', captainId, shipId, homePortId: portId,
    lod: 'far', far: { path: [], seg: 0, segProgressKm: 0, avgSpeedKn: 0 },
    plan: { kind: 'idle' }, behavior: 'sail', spawnedAtTick: state.tick,
  };
  state.agents[id] = agent;
}

/** Reconciles generic trader cohorts at initialization and on day boundaries. */
export function reconcileTraderPopulation(state: WorldState, data: GameData): void {
  const target = data.population?.traderPerPort ?? 0;
  if (target === 0) return;
  const playerShip = state.ships[state.captains[state.playerCaptainId]!.shipId!]!;
  for (const port of [...data.ports].sort((a, b) => a.id.localeCompare(b.id))) {
    const residents = Object.values(state.agents)
      .filter((agent) => agent.role === 'trader' && agent.homePortId === port.id)
      .sort((a, b) => Number(a.id.slice(6)) - Number(b.id.slice(6)));
    for (const agent of residents.slice(target)) {
      const ship = state.ships[agent.shipId];
      if (!ship || agent.lod !== 'far' || realDistance(ship, playerShip) <= FAR_DISTANCE_KM)
        continue;
      delete state.agents[agent.id];
      delete state.ships[agent.shipId];
      delete state.captains[agent.captainId];
    }
    for (let count = residents.length; count < target && Object.keys(state.agents).length < MAX_FAR_AGENTS; count += 1)
      spawnTrader(state, data, port.id);
  }
}
