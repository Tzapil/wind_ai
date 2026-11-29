import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import balanceJson from '../../client/public/data/balance.json';
import goodsJson from '../../client/public/data/goods.json';
import portsJson from '../../client/public/data/ports.json';
import shipJson from '../../client/public/data/ship.json';
import windJson from '../../client/public/data/wind.json';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
} from '../src/data/schemas.js';
import { crewMultiplier, overloadMultiplier } from '../src/movement.js';
import { parseNavGrid } from '../src/nav/navgrid.js';
import { findRoute } from '../src/nav/pathfinding.js';
import type { GameData } from '../src/types.js';
import { realDistance } from '../src/util/geo.js';
import { angleDifference, normalizeAngle } from '../src/util/math.js';
import { estimateVoyage } from '../src/voyage.js';
import { pointOfSailMultiplier, windAt } from '../src/wind.js';
import { createWorld } from '../src/world.js';

const data: GameData = {
  goods: goodsJson.map((item) => GoodDefSchema.parse(item)),
  ports: portsJson.map((item) => PortDefSchema.parse(item)),
  ships: [ShipDefSchema.parse(shipJson)],
  wind: WindDefSchema.parse(windJson),
  balance: BalanceSchema.parse(balanceJson),
  nav: parseNavGrid(
    await readFile(
      new URL('../../client/public/data/navgrid.bin', import.meta.url),
    ),
  ),
};

describe('estimateVoyage', () => {
  it('uses the A* length and sums 50 km wind segments with the authored provisions formula', () => {
    const state = createWorld(data, { seed: 1, playerName: 'Captain' });
    const origin = data.ports.find((port) => port.id === 'athens')!;
    const destination = data.ports.find((port) => port.id === 'istanbul')!;
    const route = findRoute(data.nav, origin.anchorage, destination.anchorage)!;
    const estimate = estimateVoyage(state, data, destination.id);
    expect(estimate.reachable).toBe(true);
    expect(estimate.distanceKm).toBe(route.distanceKm);

    const ship = state.player.ship;
    const speed =
      data.ships[0]!.vmaxKn *
      crewMultiplier(ship, data.ships[0]!, data.balance) *
      overloadMultiplier(ship, data.ships[0]!, data.balance);
    let expectedDays = 0;
    let from = origin.anchorage;
    for (const to of route.waypoints) {
      const leg = realDistance(from, to);
      const segments = Math.ceil(leg / 50);
      const course = normalizeAngle(
        (Math.atan2(to.x - from.x, from.y - to.y) * 180) / Math.PI,
      );
      for (let index = 0; index < segments; index += 1) {
        const fraction = (index + 0.5) / segments;
        const theta = Math.abs(
          angleDifference(
            course,
            windAt(
              state,
              data,
              from.x + (to.x - from.x) * fraction,
              from.y + (to.y - from.y) * fraction,
            ),
          ),
        );
        const factor =
          theta <= data.balance.tacking.triggerDeg
            ? pointOfSailMultiplier(
                data.balance.tacking.tackDeg,
                data.balance,
              ) * Math.cos((data.balance.tacking.tackDeg * Math.PI) / 180)
            : pointOfSailMultiplier(theta, data.balance);
        expectedDays += leg / segments / (speed * factor * 44.448);
      }
      from = to;
    }
    expect(estimate.days).toBeCloseTo(expectedDays, 10);
    expect(estimate.provisionsNeeded).toBe(
      Math.ceil((expectedDays * ship.crew * 1.3) / 10),
    );
  });

  it('rejects the current port and sea locations', () => {
    const state = createWorld(data, { seed: 2, playerName: 'Captain' });
    expect(estimateVoyage(state, data, 'athens').reachable).toBe(false);
    state.player.location = { kind: 'sea' };
    expect(estimateVoyage(state, data, 'istanbul').reachable).toBe(false);
  });
});
