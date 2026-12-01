import type { Agent, GameData, WorldState } from './types.js';
import { navFromShip, promotePlayer } from './actors.js';
import { initialSkills } from './skills.js';
import { int } from './util/rng.js';
import { realDistance, scaleAt } from './util/geo.js';
import { findRoute } from './nav/pathfinding.js';
import { quoteTrade, unitPrice } from './market.js';
import { applyTrade } from './trading.js';
import { windAt, pointOfSailMultiplier } from './wind.js';
import { crewMultiplier } from './movement.js';
import { TICKS_PER_HOUR } from './time.js';
import type { MapPoint } from './util/geo.js';

const MAX_FAR_AGENTS = 350;
const FAR_DISTANCE_KM = 180;
const NEAR_DISTANCE_KM = 150;
const MAX_NEAR_AGENTS = 30;
const MIN_LOD_TICKS = 100;
const KM_PER_KNOT_HOUR = 1.852;
const routeCaches = new WeakMap<GameData, Map<string, MapPoint[] | null>>();
type TradeChoice = { destinationPortId: string; goodId: string; score: number };
const tradeChoices = new WeakMap<GameData['ports'], Map<string, TradeChoice[]>>();

function agentNumber(agent: Agent): number {
  return Number(agent.id.slice(6));
}

/** The shared 50 km encounter and traffic cell for far agents. */
export function spatialCell(point: MapPoint): string {
  const scale = scaleAt(point.y);
  return `${Math.floor(point.x * scale / 50)}:${Math.floor(point.y * scale / 50)}`;
}

/** Traffic loses ten percent per game day. */
export function decayTraffic(state: WorldState): void {
  for (const cell of Object.keys(state.traffic)) {
    const value = state.traffic[cell]! * 0.9;
    if (value < 0.01) delete state.traffic[cell];
    else state.traffic[cell] = value;
  }
}

function routeBetween(data: GameData, fromId: string, toId: string): MapPoint[] | null {
  let cache = routeCaches.get(data);
  if (!cache) {
    cache = new Map();
    routeCaches.set(data, cache);
  }
  const key = `${fromId}:${toId}`;
  if (cache.has(key)) return cache.get(key)!;
  const from = data.ports.find((port) => port.id === fromId)!;
  const to = data.ports.find((port) => port.id === toId)!;
  const result = findRoute(data.nav, from.anchorage, to.anchorage);
  const path = result ? [from.anchorage, ...result.waypoints] : null;
  cache.set(key, path);
  return path;
}

function preferredTrades(data: GameData, portId: string): TradeChoice[] {
  let cache = tradeChoices.get(data.ports);
  if (!cache) {
    cache = new Map();
    tradeChoices.set(data.ports, cache);
  }
  const existing = cache.get(portId);
  if (existing) return existing;
  const origin = data.ports.find((port) => port.id === portId)!;
  const choices: TradeChoice[] = [];
  for (const destination of data.ports) {
    if (destination.id === portId) continue;
    const distance = realDistance(origin.anchorage, destination.anchorage);
    for (const good of data.goods) {
      if (!origin.market[good.id]?.sells) continue;
      const buy = unitPrice(data, portId, good.id, origin.market[good.id]!.target, 'buy');
      const sell = unitPrice(data, destination.id, good.id,
        destination.market[good.id]!.target, 'sell');
      const margin = sell - buy;
      if (margin < good.basePrice * (data.population?.minTradeMarginRatio ?? 0)) continue;
      choices.push({ destinationPortId: destination.id, goodId: good.id,
        score: margin / Math.max(distance, 50) });
    }
  }
  choices.sort((a, b) => b.score - a.score ||
    a.destinationPortId.localeCompare(b.destinationPortId) || a.goodId.localeCompare(b.goodId));
  cache.set(portId, choices);
  return choices;
}

function departTrader(state: WorldState, data: GameData, agent: Agent,
  routeBudget: { remaining: number }): void {
  const captain = state.captains[agent.captainId]!;
  const ship = state.ships[agent.shipId]!;
  if (captain.location.kind !== 'port' || !agent.far) return;
  const originId = captain.location.portId;
  const choices = preferredTrades(data, originId).slice(0, 20);
  const offset = Number(agent.id.slice(6)) % choices.length;
  for (let index = 0; index < Math.min(5, choices.length); index += 1) {
    const choice = choices[(offset + index) % choices.length]!;
    const good = data.goods.find((entry) => entry.id === choice.goodId)!;
    const shipDef = data.ships.find((entry) => entry.id === ship.typeId)!;
    const capacity = Math.max(0, Math.floor((shipDef.hold - ship.provisions) / good.weight));
    const stock = state.ports[originId]!.market[good.id]!.stock;
    const affordable = Math.min(capacity, stock, data.population?.tradeQtyPerVoyage ??
      data.balance.batchSize, Math.floor(captain.silver /
      unitPrice(data, originId, good.id, stock, 'buy', state, captain.id)));
    if (affordable < 1) continue;
    let low = 0;
    let high = affordable;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      const quote = quoteTrade(state, data,
        { portId: originId, goodId: good.id, side: 'buy', qty: middle }, ship.id);
      if (quote.ok) low = middle;
      else high = middle - 1;
    }
    const quantity = low;
    if (quantity < 1) continue;
    const quote = quoteTrade(state, data,
      { portId: originId, goodId: good.id, side: 'buy', qty: quantity }, ship.id);
    if (!quote.ok) continue;
    const destination = data.ports.find((entry) => entry.id === choice.destinationPortId)!;
    const expectedSell = captain.notes[destination.id]?.goods[good.id]?.sell ??
      unitPrice(data, destination.id, good.id, destination.market[good.id]!.target,
        'sell', state, captain.id);
    if (expectedSell - quote.avgUnitPrice <
      good.basePrice * (data.population?.minTradeMarginRatio ?? 0)) continue;
    if (routeBudget.remaining === 0) return;
    routeBudget.remaining -= 1;
    const path = routeBetween(data, originId, choice.destinationPortId);
    if (!path) continue;
    applyTrade(state, { type: 'BuyGoods', goodId: good.id, qty: quantity }, data, ship.id);
    captain.stats.tradesCount += 1;
    agent.plan = { kind: 'trade', destinationPortId: choice.destinationPortId };
    agent.far.path = path;
    agent.far.seg = 0;
    agent.far.segProgressKm = 0;
    captain.location = { kind: 'sea' };
    captain.stats.voyages.push({ fromPortId: originId, toPortId: null,
      tradeGoodId: good.id,
      startTick: state.tick, endTick: null, profit: 0 });
    ship.anchored = false;
    ship.sails = 2;
    ship.routePortId = choice.destinationPortId;
    return;
  }
}

function finishTraderVoyage(state: WorldState, data: GameData, agent: Agent): void {
  const captain = state.captains[agent.captainId]!;
  const ship = state.ships[agent.shipId]!;
  if (captain.location.kind !== 'port' || agent.plan.kind !== 'trade') return;
  const portId = captain.location.portId;
  const voyage = captain.stats.voyages.at(-1);
  if (voyage && voyage.endTick === null) {
    voyage.toPortId = portId;
    voyage.endTick = state.tick;
  }
  for (const lot of [...ship.cargo]) {
    const events = applyTrade(state,
      { type: 'SellGoods', goodId: lot.goodId, qty: lot.qty }, data, ship.id);
    for (const event of events) {
      if (event.type === 'TradeProfit') {
        captain.stats.totalProfit += event.profit;
        if (voyage) voyage.profit += event.profit;
      }
    }
    captain.stats.tradesCount += 1;
  }
  agent.far = { path: [], seg: 0, segProgressKm: 0, avgSpeedKn: 0 };
  agent.plan = { kind: 'idle' };
  ship.nav = navFromShip(ship);
}

function advanceFarTrader(state: WorldState, data: GameData, agent: Agent,
  routeBudget: { remaining: number }): void {
  const far = agent.far;
  if (!far) return;
  const captain = state.captains[agent.captainId]!;
  const ship = state.ships[agent.shipId]!;
  if (captain.location.kind === 'port') departTrader(state, data, agent, routeBudget);
  if (agent.plan.kind !== 'trade' || far.path.length < 2) return;
  const def = data.ships.find((entry) => entry.id === ship.typeId)!;
  const previousCell = spatialCell(ship);
  const next = far.path[far.seg + 1]!;
  const heading = (Math.atan2(next.x - ship.x, ship.y - next.y) * 180 / Math.PI + 360) % 360;
  const windFrom = windAt(state, data, ship.x, ship.y);
  const theta = Math.abs(((heading - windFrom + 540) % 360) - 180);
  far.avgSpeedKn = def.vmaxKn * crewMultiplier(ship, def, data.balance) *
    pointOfSailMultiplier(theta, data.balance);
  ship.speedKn = far.avgSpeedKn;
  ship.heading = heading;
  let remainingKm = far.avgSpeedKn * KM_PER_KNOT_HOUR;
  while (remainingKm > 0 && far.seg < far.path.length - 1) {
    const start = far.path[far.seg]!;
    const end = far.path[far.seg + 1]!;
    const lengthKm = realDistance(start, end);
    const movedKm = Math.min(remainingKm, lengthKm - far.segProgressKm);
    far.segProgressKm += movedKm;
    remainingKm -= movedKm;
    const fraction = lengthKm === 0 ? 1 : Math.min(1, far.segProgressKm / lengthKm);
    ship.x = start.x + (end.x - start.x) * fraction;
    ship.y = start.y + (end.y - start.y) * fraction;
    captain.sailedKm += movedKm;
    if (fraction === 1) {
      far.seg += 1;
      far.segProgressKm = 0;
    }
  }
  ship.nav = navFromShip(ship);
  const currentCell = spatialCell(ship);
  if (state.schemaVersion >= 10 && currentCell !== previousCell)
    state.traffic[currentCell] = (state.traffic[currentCell] ?? 0) + 1;
  if (far.seg !== far.path.length - 1) return;
  const portId = agent.plan.destinationPortId;
  const port = data.ports.find((entry) => entry.id === portId)!;
  ship.x = port.anchorage.x;
  ship.y = port.anchorage.y;
  ship.speedKn = 0;
  ship.anchored = true;
  ship.sails = 0;
  ship.routePortId = null;
  ship.route = [];
  ship.routeLegStart = null;
  captain.location = { kind: 'port', portId };
  finishTraderVoyage(state, data, agent);
}

/** Switches between hourly route travel and full ship navigation without moving the vessel. */
export function reconcileAgentLod(state: WorldState, data: GameData): void {
  const player = state.ships[state.captains[state.playerCaptainId]!.shipId!]!;
  const ordered = Object.values(state.agents).sort((a, b) => agentNumber(a) - agentNumber(b));
  let nearCount = ordered.filter((agent) => agent.lod === 'near').length;
  for (const agent of ordered) {
    if (agent.lod !== 'near' || state.tick - agent.lastLodTick < MIN_LOD_TICKS) continue;
    const ship = state.ships[agent.shipId]!;
    if (realDistance(ship, player) <= FAR_DISTANCE_KM || ship.combatZoneId) continue;
    if (agent.plan.kind === 'trade' && state.captains[agent.captainId]!.location.kind === 'sea') {
      const destinationId = agent.plan.destinationPortId;
      const destination = data.ports.find((port) => port.id === destinationId);
      const remaining = [...ship.route];
      if (remaining.length === 0 && destination) remaining.push(destination.anchorage);
      agent.far = { path: [{ x: ship.x, y: ship.y }, ...remaining],
        seg: 0, segProgressKm: 0, avgSpeedKn: ship.speedKn };
    } else agent.far = { path: [], seg: 0, segProgressKm: 0, avgSpeedKn: 0 };
    ship.route = [];
    ship.routeLegStart = null;
    ship.nav = navFromShip(ship);
    agent.lod = 'far';
    agent.lastLodTick = state.tick;
    nearCount -= 1;
  }
  for (const agent of ordered.filter((entry) => entry.lod === 'far')
    .sort((a, b) => realDistance(state.ships[a.shipId]!, player) -
      realDistance(state.ships[b.shipId]!, player) || agentNumber(a) - agentNumber(b))) {
    if (nearCount >= MAX_NEAR_AGENTS || state.tick - agent.lastLodTick < MIN_LOD_TICKS) continue;
    const ship = state.ships[agent.shipId]!;
    if (realDistance(ship, player) >= NEAR_DISTANCE_KM) continue;
    const far = agent.far;
    if (agent.plan.kind === 'trade' && far && far.path.length > far.seg + 1) {
      ship.route = far.path.slice(far.seg + 1);
      ship.routeLegStart = { x: ship.x, y: ship.y };
      ship.routePortId = agent.plan.destinationPortId;
      ship.steer = 0;
    }
    agent.lod = 'near';
    agent.lastLodTick = state.tick;
    nearCount += 1;
  }
}

/** Completes near voyages and starts the next trader journey on the hourly queue. */
export function advanceNearAgents(state: WorldState, data: GameData): void {
  const routeBudget = { remaining: 5 };
  for (const agent of Object.values(state.agents).sort((a, b) => agentNumber(a) - agentNumber(b))) {
    if (agent.lod !== 'near') continue;
    const captain = state.captains[agent.captainId]!;
    if (captain.location.kind !== 'port') continue;
    finishTraderVoyage(state, data, agent);
    if (Number(agent.id.slice(6)) % TICKS_PER_HOUR !== state.tick % TICKS_PER_HOUR) continue;
    departTrader(state, data, agent, routeBudget);
    if (agent.plan.kind === 'trade' && agent.far) {
      const ship = state.ships[agent.shipId]!;
      ship.route = agent.far.path.slice(1);
      ship.routeLegStart = { x: ship.x, y: ship.y };
      ship.nav = navFromShip(ship);
    }
  }
}

/** Advances one twenty-fifth of the far fleet per tick, once per game hour per agent. */
export function advanceFarAgents(state: WorldState, data: GameData): void {
  const routeBudget = { remaining: 5 };
  for (const agent of Object.values(state.agents).sort((a, b) =>
    Number(a.id.slice(6)) - Number(b.id.slice(6)))) {
    if (agent.lod !== 'far' || Number(agent.id.slice(6)) % TICKS_PER_HOUR !==
      state.tick % TICKS_PER_HOUR) continue;
    advanceFarTrader(state, data, agent, routeBudget);
  }
}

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
    lastLodTick: 0,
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
