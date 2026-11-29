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
    await readFile(
      new URL('../../client/public/data/navgrid.bin', import.meta.url),
    ),
  ),
};
const athens = data.ports.find((port) => port.id === 'athens')!;
const istanbul = data.ports.find((port) => port.id === 'istanbul')!;

describe('port entry and exit', () => {
  it('sails from Athens to Istanbul after a single departure and course order', () => {
    const state = createWorld(data, { seed: 1, playerName: 'Captain' });
    const events = step(state, [
      { type: 'LeavePort' },
      { type: 'SetCourseToPort', portId: 'istanbul' },
      { type: 'SetSails', level: 2 },
    ], data);
    expect(events).toContainEqual({ type: 'PortLeft', portId: 'athens' });
    expect(events).toContainEqual(expect.objectContaining({ type: 'CourseSet' }));
    for (
      let tick = 0;
      tick < 10000 && state.player.location.kind === 'sea';
      tick += 1
    )
      step(state, [], data);
    expect(state.player.location).toEqual({ kind: 'port', portId: 'istanbul' });
  });

  it('leaves at the anchorage on the exit heading and starts one voyage', () => {
    const state = createWorld(data, { seed: 1, playerName: 'Captain' });
    const ship = state.player.ship;
    ship.sails = 2;
    ship.heading = 100;
    expect(step(state, [{ type: 'LeavePort' }], data)).toContainEqual({
      type: 'PortLeft',
      portId: 'athens',
    });
    expect(state.player.location).toEqual({ kind: 'sea' });
    expect({ x: ship.x, y: ship.y }).toEqual(athens.anchorage);
    expect(ship.heading).toBe(athens.exitHeading);
    expect(ship.sails).toBe(0);
    expect(ship.anchored).toBe(false);
    expect(state.stats.voyages).toEqual([
      {
        fromPortId: 'athens',
        toPortId: null,
        startTick: state.tick - 1,
        endTick: null,
        profit: 0,
      },
    ]);
    expect(step(state, [{ type: 'LeavePort' }], data)).toContainEqual({
      type: 'CommandRejected',
      command: 'LeavePort',
      reason: 'not_in_port',
    });
    expect(state.stats.voyages).toHaveLength(1);
  });

  it('enters the destination within the authored radius and ends the voyage', () => {
    const state = createWorld(data, { seed: 2, playerName: 'Captain' });
    step(state, [{ type: 'LeavePort' }], data);
    expect(
      step(state, [{ type: 'SetCourseToPort', portId: 'istanbul' }], data),
    ).toContainEqual(expect.objectContaining({ type: 'CourseSet' }));
    const ship = state.player.ship;
    ship.x = istanbul.anchorage.x;
    ship.y = istanbul.anchorage.y + data.balance.portEnterRadiusKm / 2;
    ship.morale = 50;
    const events = step(state, [], data);
    expect(events).toContainEqual({ type: 'PortEntered', portId: 'istanbul' });
    expect(events).not.toContainEqual({ type: 'Arrived' });
    expect(state.player.location).toEqual({ kind: 'port', portId: 'istanbul' });
    expect({ x: ship.x, y: ship.y }).toEqual(istanbul.anchorage);
    expect(ship.speedKn).toBe(0);
    expect(ship.route).toEqual([]);
    expect(ship.routePortId).toBeNull();
    expect(ship.morale).toBe(100);
    expect(state.stats.voyages).toEqual([
      {
        fromPortId: 'athens',
        toPortId: 'istanbul',
        startTick: 200,
        endTick: state.tick,
        profit: 0,
      },
    ]);
    expect(step(state, [], data)).not.toContainEqual({
      type: 'PortEntered',
      portId: 'istanbul',
    });
  });

  it('does not enter when passing an anchorage without a port route', () => {
    const state = createWorld(data, { seed: 3, playerName: 'Captain' });
    step(state, [{ type: 'LeavePort' }], data);
    const ship = state.player.ship;
    ship.x = istanbul.anchorage.x;
    ship.y = istanbul.anchorage.y;
    ship.sails = 2;
    expect(step(state, [], data)).not.toContainEqual({
      type: 'PortEntered',
      portId: 'istanbul',
    });
    expect(state.player.location).toEqual({ kind: 'sea' });
    expect(state.stats.voyages[0]?.endTick).toBeNull();
  });
});
