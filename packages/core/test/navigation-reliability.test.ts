import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import balance from '../../client/public/data/balance.json';
import goods from '../../client/public/data/goods.json';
import ports from '../../client/public/data/ports.json';
import ship from '../../client/public/data/ship.json';
import wind from '../../client/public/data/wind.json';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
} from '../src/data/schemas.js';
import { parseNavGrid } from '../src/nav/navgrid.js';
import { step } from '../src/step.js';
import type { GameData } from '../src/types.js';
import { createWorld } from '../src/world.js';

const data: GameData = {
  goods: goods.map((item) => GoodDefSchema.parse(item)),
  ports: ports.map((item) => PortDefSchema.parse(item)),
  ships: [ShipDefSchema.parse(ship)],
  wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance),
  nav: parseNavGrid(
    await readFile(new URL('../../client/public/data/navgrid.bin', import.meta.url)),
  ),
};

function sail(seed: number, fromPortId: string, toPortId: string): {
  entered: boolean;
  groundings: number;
  longestStop: number;
} {
  const state = createWorld(data, { seed, playerName: 'Captain' });
  if (fromPortId !== 'athens')
    step(state, [{ type: 'DevTeleport', portId: fromPortId }], data);
  const commands = [
    { type: 'LeavePort' as const },
    { type: 'SetCourseToPort' as const, portId: toPortId },
    { type: 'SetSails' as const, level: 2 as const },
  ];
  expect(step(state, commands, data)).toContainEqual(
    expect.objectContaining({ type: 'CourseSet' }),
  );
  let groundings = 0;
  let stoppedTicks = 0;
  let longestStop = 0;
  for (let tick = 0; tick < 20_000; tick += 1) {
    groundings += step(state, [], data).filter(
      (event) => event.type === 'RanAground',
    ).length;
    if (state.player.ship.speedKn === 0) {
      stoppedTicks += 1;
      longestStop = Math.max(longestStop, stoppedTicks);
    } else stoppedTicks = 0;
    if (state.player.location.kind === 'port')
      return {
        entered: state.player.location.portId === toPortId,
        groundings,
        longestStop,
      };
  }
  return { entered: false, groundings, longestStop };
}

describe('autocourse on the real coastline', () => {
  it.each(['athens', 'alexandria'])(
    'reaches the destination without grounding from %s across twenty winds',
    (fromPortId) => {
      const toPortId = fromPortId === 'athens' ? 'istanbul' : 'athens';
      for (let seed = 1; seed <= 20; seed += 1) {
        const result = sail(seed, fromPortId, toPortId);
        expect(result.entered, `seed ${seed}`).toBe(true);
        expect(result.groundings, `seed ${seed}`).toBe(0);
        expect(result.longestStop, `seed ${seed}`).toBeLessThan(30);
      }
    },
    120_000,
  );
});
