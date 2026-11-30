import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import process from 'node:process';
import { createWorld, estimateVoyage, quoteTrade, SkillDefSchema } from '../../packages/core/dist/index.js';
import { loadData } from './index.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const minimumProfit = 150;
const minimumRoutes = 6;

/** Find distinct profitable port pairs using actual batch quotes and a tartane route. */
export async function profitableRoutes() {
  const data = await loadData();
  data.skills = JSON.parse(await readFile(resolve(root, 'packages/client/public/data/skills.json'), 'utf8'))
    .map((skill) => SkillDefSchema.parse(skill));
  const state = createWorld(data, { seed: 1, playerName: 'Bot' });
  const captain = state.captains[state.playerCaptainId];
  captain.skills.trading.level = 30;
  captain.modVersion += 1;
  state.player.silver = 1_000_000;
  const quantity = data.ships[0].hold - state.player.ship.provisions;
  const found = [];
  for (const source of data.ports) {
    for (const destination of data.ports) {
      if (source.id === destination.id) continue;
      let best = null;
      for (const good of data.goods) {
        if (!source.market[good.id]?.sells) continue;
        state.player.location = { kind: 'port', portId: source.id };
        state.player.ship.cargo = [];
        const buy = quoteTrade(state, data, { portId: source.id, goodId: good.id, side: 'buy', qty: quantity });
        if (!buy.ok) continue;
        state.player.location = { kind: 'port', portId: destination.id };
        state.player.ship.cargo = [{ goodId: good.id, qty: quantity, totalCost: buy.total, originPortId: source.id }];
        const sell = quoteTrade(state, data, { portId: destination.id, goodId: good.id, side: 'sell', qty: quantity });
        if (!sell.ok) continue;
        const margin = sell.total - buy.total;
        if (margin >= minimumProfit && (!best || margin > best.margin)) best = { goodId: good.id, margin };
      }
      if (!best) continue;
      state.player.location = { kind: 'port', portId: source.id };
      state.player.ship.cargo = [{ goodId: best.goodId, qty: quantity, totalCost: 0, originPortId: source.id }];
      const voyage = estimateVoyage(state, data, destination.id);
      if (!voyage.reachable || voyage.provisionsNeeded > state.player.ship.provisions) continue;
      const profit = best.margin - voyage.provisionsNeeded * source.provisionPrice;
      if (profit >= minimumProfit) found.push({ from: source.id, to: destination.id,
        good: best.goodId, profit, days: Math.round(voyage.days * 10) / 10 });
      if (found.length >= minimumRoutes) return found;
    }
  }
  return found;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const routes = await profitableRoutes();
  process.stdout.write(`${JSON.stringify(routes, null, 2)}\n`);
  if (routes.length < minimumRoutes) process.exitCode = 1;
}
