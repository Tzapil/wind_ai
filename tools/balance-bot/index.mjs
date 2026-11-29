import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import {
  BalanceSchema, GoodDefSchema, PortDefSchema, ShipDefSchema, WindDefSchema,
  createWorld, estimateVoyage, overloadMultiplier, parseNavGrid, quoteTrade, step,
} from '../../packages/core/dist/index.js';
import { planLoad } from './planning.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dayTicks = 600;
const ticksPerSecond = 10;
const seaTimeScale = 4;
const maxNoMovementTicks = 2 * dayTicks;

async function json(path) {
  return JSON.parse(await readFile(resolve(root, path), 'utf8'));
}

export async function loadData() {
  return {
    goods: (await json('packages/client/public/data/goods.json')).map((item) => GoodDefSchema.parse(item)),
    ports: (await json('packages/client/public/data/ports.json')).map((item) => PortDefSchema.parse(item)),
    ships: [ShipDefSchema.parse(await json('packages/client/public/data/ship.json'))],
    wind: WindDefSchema.parse(await json('packages/client/public/data/wind.json')),
    balance: BalanceSchema.parse(await json('packages/client/public/data/balance.json')),
    nav: parseNavGrid(new Uint8Array(await readFile(resolve(root, 'packages/client/public/data/navgrid.bin')))),
  };
}

function command(state, data, input) {
  const events = step(state, [input], data);
  const rejected = events.find((event) => event.type === 'CommandRejected' || event.type === 'CourseUnreachable');
  if (rejected) throw new Error(`${input.type}: ${JSON.stringify(rejected)}`);
  return events;
}

function choosePlan(state, data) {
  const current = state.player.location.portId;
  const ship = state.player.ship;
  const shipDef = data.ships.find((item) => item.id === ship.typeId);
  if (!shipDef) throw new Error(`Unknown ship type: ${ship.typeId}`);
  const hold = shipDef.hold;
  let best = null;
  let explore = null;
  for (const port of data.ports) {
    if (port.id === current) continue;
    const estimate = estimateVoyage(state, data, port.id);
    if (!estimate.reachable || !Number.isFinite(estimate.days) || estimate.days <= 0) continue;
    const emptyLoad = planLoad(ship, shipDef, data.balance, estimate.days, 0, overloadMultiplier);
    if (!emptyLoad) continue;
    const provisionPrice = data.ports.find((item) => item.id === current).provisionPrice;
    const note = state.player.notes[port.id];
    if (!note && state.player.silver >= emptyLoad.provisions * provisionPrice &&
      (!explore || emptyLoad.days < explore.days)) {
      explore = { portId: port.id, ...emptyLoad, goodId: null, qty: 0, score: 0 };
    }
    if (!note) continue;
    for (const good of data.goods) {
      if (!data.ports.find((item) => item.id === current).market[good.id].sells) continue;
      const knownSell = note.goods[good.id]?.sell;
      if (!knownSell) continue;
      const existingCargo = ship.cargo.reduce((sum, lot) => sum + lot.qty, 0);
      const maxQty = Math.min(hold - ship.provisions - existingCargo, state.ports[current].market[good.id].stock);
      for (let qty = 1; qty <= maxQty; qty++) {
        const load = planLoad(ship, shipDef, data.balance, estimate.days, qty, overloadMultiplier);
        if (!load) continue;
        const quote = quoteTrade(state, data, { portId: current, goodId: good.id, side: 'buy', qty });
        const provisionCost = load.provisions * provisionPrice;
        if (!quote.ok || quote.total + provisionCost > state.player.silver) continue;
        const expectedProfit = qty * knownSell - quote.total - provisionCost;
        const score = expectedProfit / load.days;
        if (score > 0 && (!best || score > best.score)) {
          best = { portId: port.id, ...load, goodId: good.id, qty, score };
        }
      }
    }
  }
  return best ?? explore;
}

function addEvents(result, events) {
  for (const event of events) {
    if (event.type === 'ProvisionsBought') result.provisionCost += event.cost;
    if (event.type === 'CrewHired') result.hireCost += event.cost;
    if (event.type === 'TradeExecuted') {
      if (event.side === 'buy') result.purchaseCost += event.total;
      else result.sales += event.total;
    }
    if (event.type === 'RanAground') result.groundings++;
  }
}

/** Runs one deterministic, browser-free merchant session for the requested game days. */
export function runSeed(data, seed, days = 100) {
  const state = createWorld(data, { seed, playerName: 'Bot' });
  const crew = [4, 6, 8, 10, 12][(seed - 1) % 5];
  const result = {
    seed, crew, requestedDays: days, completed: false, stalled: false, stallReason: null, voyages: [], routes: {},
    goalMinutes: null, provisionCost: 0, hireCost: 0, purchaseCost: 0, sales: 0,
    groundings: 0, realMinutes: 0, endSilver: 0,
  };
  if (crew > state.player.ship.crew) addEvents(result, command(state, data, { type: 'HireCrew', count: crew - state.player.ship.crew }));
  if (crew < state.player.ship.crew) command(state, data, { type: 'DismissCrew', count: state.player.ship.crew - crew });
  const endTick = state.tick + days * dayTicks;
  let lastMovement = state.tick;
  let lastPosition = { x: state.player.ship.x, y: state.player.ship.y };
  let activePlan = null;
  while (state.tick < endTick) {
    if (state.player.location.kind === 'port') {
      const portId = state.player.location.portId;
      const portTick = state.tick;
      if (activePlan) {
        const voyage = state.stats.voyages.at(-1);
        if (voyage?.endTick !== null) {
          for (const lot of [...state.player.ship.cargo]) {
            addEvents(result, command(state, data, { type: 'SellGoods', goodId: lot.goodId, qty: lot.qty }));
          }
          const route = `${voyage.fromPortId} → ${portId}`;
          result.routes[route] = (result.routes[route] ?? 0) + 1;
          result.voyages.push({ route, ticks: voyage.endTick - voyage.startTick,
            profit: result.sales - activePlan.salesBefore - (result.purchaseCost - activePlan.purchaseBefore)
              - (result.provisionCost - activePlan.provisionBefore) });
        }
      }
      const shipDef = data.ships.find((item) => item.id === state.player.ship.typeId);
      if (!shipDef) throw new Error(`Unknown ship type: ${state.player.ship.typeId}`);
      if (state.player.ship.crew < crew) {
        const port = data.ports.find((item) => item.id === portId);
        const affordable = Math.floor(state.player.silver / port.crewHirePrice);
        const count = Math.min(crew - state.player.ship.crew, affordable);
        if (count > 0) addEvents(result, command(state, data, { type: 'HireCrew', count }));
      }
      if (state.player.ship.crew < shipDef.crewMin) {
        result.stalled = true;
        result.stallReason = 'insufficient_crew';
        break;
      }
      const plan = choosePlan(state, data);
      if (!plan) { result.stalled = true; result.stallReason = 'no_profitable_route'; break; }
      const purchaseBefore = result.purchaseCost;
      const provisionBefore = result.provisionCost;
      const salesBefore = result.sales;
      if (plan.provisions > 0) addEvents(result, command(state, data, { type: 'BuyProvisions', qty: plan.provisions }));
      if (plan.goodId && plan.qty > 0) {
        let qty = plan.qty;
        while (qty > 0 && !quoteTrade(state, data, { portId, goodId: plan.goodId, side: 'buy', qty }).ok) qty--;
        if (qty > 0) addEvents(result, command(state, data, { type: 'BuyGoods', goodId: plan.goodId, qty }));
      }
      addEvents(result, command(state, data, { type: 'LeavePort' }));
      addEvents(result, command(state, data, { type: 'SetSails', level: 2 }));
      addEvents(result, command(state, data, { type: 'SetCourseToPort', portId: plan.portId }));
      activePlan = { purchaseBefore, provisionBefore, salesBefore };
      lastPosition = { x: state.player.ship.x, y: state.player.ship.y };
      lastMovement = state.tick;
      result.realMinutes += (state.tick - portTick) / ticksPerSecond / 60;
    } else {
      const events = step(state, [], data);
      addEvents(result, events);
      result.realMinutes += 1 / ticksPerSecond / seaTimeScale / 60;
      if (Math.hypot(state.player.ship.x - lastPosition.x, state.player.ship.y - lastPosition.y) >= 1) {
        lastPosition = { x: state.player.ship.x, y: state.player.ship.y };
        lastMovement = state.tick;
      }
      if (state.tick - lastMovement > maxNoMovementTicks) {
        result.stalled = true;
        result.stallReason = 'no_movement';
        break;
      }
    }
    if (result.goalMinutes === null && state.player.silver >= data.balance.goalSilver) result.goalMinutes = result.realMinutes;
  }
  result.completed = state.tick >= endTick;
  result.endSilver = state.player.silver;
  result.endTick = state.tick;
  return result;
}

export function summarize(results, data) {
  const voyages = results.flatMap((result) => result.voyages);
  const neighboring = voyages.filter((voyage) =>
    voyage.route === 'beirut → alexandria' || voyage.route === 'alexandria → beirut');
  const total = (key) => results.reduce((sum, result) => sum + result[key], 0);
  const average = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const routes = {};
  for (const result of results) for (const [route, count] of Object.entries(result.routes)) routes[route] = (routes[route] ?? 0) + count;
  const revenue = total('sales');
  const purchase = total('purchaseCost');
  const provisions = total('provisionCost');
  const hire = total('hireCost');
  const tradingMargin = revenue - purchase;
  const dutyEstimate = purchase * data.balance.duty / (1 + data.balance.duty);
  return {
    seeds: results.length, days: results[0].requestedDays,
    completed: results.filter((r) => r.completed).length, stalled: results.filter((r) => r.stalled).length,
    stallReasons: Object.fromEntries(['no_profitable_route', 'insufficient_crew', 'no_movement'].map((reason) => [reason, results.filter((r) => r.stallReason === reason).length])),
    longVoyages: voyages.filter((voyage) => voyage.ticks > 30 * dayTicks).length,
    voyages: voyages.length, profitPerVoyage: average(voyages.map((v) => v.profit)),
    voyageMinutes: average(voyages.map((v) => v.ticks / ticksPerSecond / seaTimeScale / 60)),
    neighborMinutesAtNormalSpeed: average(neighboring.map((v) => v.ticks / ticksPerSecond / 60)),
    neighboringVoyages: neighboring.length,
    voyagesPerHour: voyages.length / (total('realMinutes') / 60),
    goalMinutes: average(results.flatMap((r) => r.goalMinutes === null ? [] : [r.goalMinutes])),
    goalReached: results.filter((r) => r.goalMinutes !== null).length,
    revenue, purchase, provisions, hire, dutyEstimate, tradingMargin,
    sinkShare: tradingMargin > 0 ? (provisions + hire + dutyEstimate) / tradingMargin : null,
    routes: Object.fromEntries(Object.entries(routes).sort((a, b) => b[1] - a[1])),
    crew: Object.fromEntries([4, 6, 8, 10, 12].map((crew) => [crew, {
      seeds: results.filter((r) => r.crew === crew).length,
      reachedGoal: results.filter((r) => r.crew === crew && r.goalMinutes !== null).length,
      stalled: results.filter((r) => r.crew === crew && r.stalled).length,
    }])),
    groundings: total('groundings'),
  };
}

function report(summary) {
  const number = (value, digits = 1) => value === null ? 'нет данных' : value.toFixed(digits);
  const voyageWord = (count) => {
    const category = new Intl.PluralRules('ru').select(count);
    return category === 'one' ? 'рейс' : category === 'few' ? 'рейса' : 'рейсов';
  };
  const rows = Object.entries(summary.routes).map(([route, count]) => `| ${route} | ${count} | ${number(count / summary.voyages * 100)}% |`).join('\n');
  const crewRows = Object.entries(summary.crew).map(([crew, values]) => `| ${crew} | ${values.reachedGoal}/${values.seeds} | ${values.stalled} |`).join('\n');
  return `# Баланс: бот-торговец (T-71)\n\n` +
    `Команда: \`pnpm balance:bot\`. ${summary.seeds} сидов × 100 игровых суток; экипаж 4, 6, 8, 10, 12 (по 10 сидов). Бот использует известные цены, выбирает максимальную ожидаемую прибыль за сутки; пока цен нет, посещает ближайший неизвестный порт. В море принят масштаб времени ×4, 10 тиков/с. Портовые команды занимают по тику.\n\n` +
    `| Показатель | Результат | Цель |\n|---|---:|---:|\n` +
    `| Завершили 100 суток | ${summary.completed}/${summary.seeds} | ${summary.seeds} |\n` +
    `| Застряли | ${summary.stalled} (нет маршрута: ${summary.stallReasons.no_profitable_route}; не хватает команды: ${summary.stallReasons.insufficient_crew}; нет движения: ${summary.stallReasons.no_movement}) | 0 |\n` +
    `| Рейсы длиннее 30 суток | ${summary.longVoyages} | — |\n` +
    `| Прибыль за рейс, серебро | ${number(summary.profitPerVoyage)} | 150–400 |\n` +
    `| Рейсов за реальный час | ${number(summary.voyagesPerHour)} | — |\n` +
    `| Средний рейс при ×4, реальные минуты | ${number(summary.voyageMinutes)} | — |\n` +
    `| Бейрут ↔ Александрия при ×1, минуты | ${number(summary.neighborMinutesAtNormalSpeed)} (${summary.neighboringVoyages} ${voyageWord(summary.neighboringVoyages)}) | 3–5 |\n` +
    `| Цель 5 000, реальные минуты среди достигших | ${number(summary.goalMinutes)} (${summary.goalReached}/${summary.seeds}) | 25–40 |\n` +
    `| Стоки / торговая маржа | ${number(summary.sinkShare === null ? null : summary.sinkShare * 100)}% | 35–50% |\n\n` +
    `Стоки: провизия ${summary.provisions}, найм ${summary.hire}, оценка пошлины ${number(summary.dutyEstimate)}. Пошлина не выделена отдельным событием ядра, поэтому оценена из стоимости закупок по ставке в \`data/balance.json\`. Знаменатель доли — выручка минус стоимость закупок.\n\n` +
    `## Маршруты\n\n| Маршрут | Рейсов | Доля |\n|---|---:|---:|\n${rows}\n\n` +
    `## Экипаж\n\n| Матросов | Достигли цели | Застряли |\n|---:|---:|---:|\n${crewRows}\n\n` +
    `## Вывод\n\nПосадок на мель: ${summary.groundings}; рейсов дольше 30 игровых суток: ${summary.longVoyages}. Отклонения от целевых диапазонов разбирать после полного прогона без застреваний, меняя только исходные данные.\n\n` +
    `## Ограничения\n\nБот выбирает один товар на рейс, использует последнюю увиденную цену продажи и не предсказывает будущий шум или влияние партии на цену. Целевые диапазоны экономики пока не достигнуты; изменение цен оставлено для отдельной настройки после проверки исправленной навигации.\n`;
}

async function main() {
  const data = await loadData();
  const seeds = Number(process.argv.find((arg) => arg.startsWith('--seeds='))?.split('=')[1] ?? 50);
  const days = Number(process.argv.find((arg) => arg.startsWith('--days='))?.split('=')[1] ?? 100);
  if (!Number.isInteger(seeds) || seeds < 1 || !Number.isInteger(days) || days < 1) throw new Error('Expected positive integer --seeds and --days');
  const results = [];
  for (let seed = 1; seed <= seeds; seed++) {
    results.push(runSeed(data, seed, days));
    if (seed % 10 === 0) process.stdout.write(`Simulated ${seed}/${seeds} seeds\n`);
  }
  const summary = summarize(results, data);
  if (seeds === 50 && days === 100) await writeFile(resolve(root, 'docs/balance.md'), report(summary), 'utf8');
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
