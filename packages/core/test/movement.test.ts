import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import goods from '../../client/public/data/goods.json';
import ports from '../../client/public/data/ports.json';
import shipDef from '../../client/public/data/ship.json';
import wind from '../../client/public/data/wind.json';
import balance from '../../client/public/data/balance.json';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
} from '../src/data/schemas.js';
import {
  crewMultiplier,
  overloadMultiplier,
  targetSpeed,
} from '../src/movement.js';
import { upgradeWorldState, type LegacyWorldState } from '../src/migration.js';
import { isWater, parseNavGrid } from '../src/nav/navgrid.js';
import { step } from '../src/step.js';
import type { GameData, NavGrid, WorldState } from '../src/types.js';
import { realDistance } from '../src/util/geo.js';
import { angleDifference } from '../src/util/math.js';
import { createWorld } from '../src/world.js';

const realGrid = parseNavGrid(
  await readFile(
    new URL('../../client/public/data/navgrid.bin', import.meta.url),
  ),
);
const openGrid: NavGrid = {
  cellKm: 1,
  width: 1000,
  height: 1000,
  originX: 2400,
  originY: -5200,
  bits: new Uint8Array(125000).fill(255),
};
const baseData: GameData = {
  goods: goods.map((item) => GoodDefSchema.parse(item)),
  ports: ports.map((item) => PortDefSchema.parse(item)),
  ships: [ShipDefSchema.parse(shipDef)],
  wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance),
  nav: openGrid,
};
const def = baseData.ships[0]!;
const b = baseData.balance;

function atSea(data: GameData = baseData, windFrom = 0): WorldState {
  const state = createWorld(data, { seed: 12, playerName: 'Captain' });
  state.player.location = { kind: 'sea' };
  state.player.ship.anchored = false;
  for (const region of Object.values(state.wind.regions)) {
    region.fromDeg = windFrom;
    region.targetFromDeg = windFrom;
    region.transitionLeft = 0;
    region.nextChangeDay = 1000;
  }
  return state;
}

describe('ship movement', () => {
  it('upgrades a version 1 route to version 2 without changing the source', () => {
    const current = atSea();
    const {
      routeLegStart: _start,
      tackSide: _side,
      provisionsExhausted: _exhausted,
      ...oldShip
    } = current.player.ship;
    expect(_start).toBeNull();
    expect(_side).toBe(0);
    expect(_exhausted).toBe(false);
    const legacy: LegacyWorldState = {
      ...current,
      schemaVersion: 1,
      player: {
        ...current.player,
        ship: { ...oldShip, route: [{ x: oldShip.x + 10, y: oldShip.y }] },
      },
    };
    const upgraded = upgradeWorldState(legacy);
    expect(upgraded.schemaVersion).toBe(4);
    expect(upgraded.player.ship.routeLegStart).toEqual({
      x: oldShip.x,
      y: oldShip.y,
    });
    expect(upgraded.player.ship.tackSide).toBe(0);
    expect(upgraded.player.ship.provisionsExhausted).toBe(false);
    expect('routeLegStart' in legacy.player.ship).toBe(false);
  });
  it('matches every speed factor in combinations of sails, wind, crew, load, and hunger', () => {
    const state = atSea();
    const ship = state.player.ship;
    for (const sails of [0, 1, 2] as const)
      for (const theta of [0, 45, 90, 180])
        for (const crew of [3, 8, 12])
          for (const load of [0, 42, 51, 60])
            for (const hungry of [false, true]) {
              if (!hungry && load === 0) continue;
              ship.sails = sails;
              ship.heading = theta;
              ship.crew = crew;
              ship.provisions = hungry ? 0 : 1;
              const cargo = load - ship.provisions;
              ship.cargo = cargo
                ? [
                    {
                      goodId: 'grain',
                      qty: cargo,
                      originPortId: 'athens',
                      totalCost: 0,
                    },
                  ]
                : [];
              const crewFactor = crew < 4 ? 0.2 : 1 - (1 - crew / 12) ** 2;
              const loadFactor =
                load <= 42 ? 1 : 1 - ((load / 60 - 0.7) / 0.3) * 0.4;
              const windFactor = new Map([
                [0, 0.15],
                [45, 0.6],
                [90, 0.85],
                [180, 0.9],
              ]).get(theta)!;
              expect(targetSpeed(ship, def, b, 0)).toBeCloseTo(
                ((7 * sails) / 2) *
                  windFactor *
                  crewFactor *
                  loadFactor *
                  (hungry ? 0.5 : 1),
                10,
              );
            }
  });

  it('uses the authored crew curve and overload thresholds', () => {
    const ship = atSea().player.ship;
    for (const [crew, expected] of [
      [3, 0.2],
      [4, 5 / 9],
      [6, 0.75],
      [8, 8 / 9],
      [10, 35 / 36],
      [12, 1],
    ]) {
      ship.crew = crew;
      expect(crewMultiplier(ship, def, b)).toBeCloseTo(expected, 9);
    }
    for (const [load, expected] of [
      [42, 1],
      [51, 0.8],
      [60, 0.6],
    ]) {
      ship.provisions = load;
      expect(overloadMultiplier(ship, def, b)).toBeCloseTo(expected, 9);
    }
  });

  it('travels the formula distance after 600 ticks with inertia', () => {
    const state = atSea(baseData, 180);
    const ship = state.player.ship;
    ship.heading = 0;
    ship.sails = 2;
    const from = { x: ship.x, y: ship.y };
    const goal = targetSpeed(ship, def, b, 180);
    let expectedKm = 0;
    let speed = 0;
    for (let tick = 0; tick < 600; tick += 1) {
      speed += (goal - speed) * b.inertia;
      if (Math.abs(goal - speed) < 0.01) speed = goal;
      expectedKm += speed * 0.07408;
      step(state, [], baseData);
    }
    expect(realDistance(from, ship) / expectedKm).toBeGreaterThan(0.97);
    expect(realDistance(from, ship) / expectedKm).toBeLessThan(1.03);
  });

  it('holds position on anchor while speed decays and rejects sea controls in port', () => {
    const state = atSea();
    const ship = state.player.ship;
    ship.speedKn = 5;
    ship.anchored = true;
    const from = { x: ship.x, y: ship.y };
    for (let i = 0; i < 200; i += 1) step(state, [], baseData);
    expect(ship.speedKn).toBe(0);
    expect({ x: ship.x, y: ship.y }).toEqual(from);
    state.player.location = { kind: 'port', portId: 'athens' };
    for (const command of [
      { type: 'SetSails', level: 2 },
      { type: 'Steer', dir: 1 },
      { type: 'ToggleAnchor' },
      { type: 'ClearCourse' },
    ] as const)
      expect(step(state, [command], baseData)).toContainEqual({
        type: 'CommandRejected',
        command: command.type,
        reason: 'in_port',
      });
  });

  it('turns at the ship limit and manual steering clears an active route', () => {
    const state = atSea();
    const ship = state.player.ship;
    ship.heading = 359;
    const destination = { x: ship.x + 50, y: ship.y - 50 };
    expect(
      step(state, [{ type: 'SetCourseToPoint', ...destination }], baseData),
    ).toContainEqual(expect.objectContaining({ type: 'CourseSet' }));
    expect(ship.heading).toBe(3);
    expect(ship.route.length).toBeGreaterThan(0);
    step(state, [{ type: 'Steer', dir: -1 }], baseData);
    expect(ship.heading).toBe(359);
    expect(ship.route).toEqual([]);
    expect(ship.routeLegStart).toBeNull();
    expect(ship.routePortId).toBeNull();
  });

  it('grounds once per episode and recovers after turning toward water', () => {
    const grid: NavGrid = {
      cellKm: 1,
      width: 20,
      height: 20,
      originX: 0,
      originY: 0,
      bits: new Uint8Array(50).fill(255),
    };
    for (let row = 0; row < 20; row += 1)
      for (let col = 10; col < 20; col += 1) {
        const index = row * 20 + col;
        grid.bits[index >> 3]! &= ~(1 << (index & 7));
      }
    const data = { ...baseData, nav: grid };
    const state = atSea(data, 270);
    const ship = state.player.ship;
    ship.x = 9.5;
    ship.y = 10.5;
    ship.heading = 90;
    ship.sails = 2;
    ship.speedKn = 7;
    let groundings = 0;
    for (let i = 0; i < 30; i += 1)
      groundings += step(state, [], data).filter(
        (event) => event.type === 'RanAground',
      ).length;
    expect(groundings).toBe(1);
    expect(ship.x).toBeLessThan(10);
    expect(isWater(grid, ship.x, ship.y)).toBe(true);
    step(state, [{ type: 'Steer', dir: -1 }], data);
    for (let i = 0; i < 50; i += 1) step(state, [], data);
    expect(ship.aground).toBe(false);
    expect(ship.x).toBeLessThan(9.5);
  });

  it('tacks along the Athens to Istanbul A* route under a north wind', () => {
    const data = { ...baseData, nav: realGrid };
    const state = atSea(data, 0);
    const ship = state.player.ship;
    ship.sails = 2;
    const set = step(
      state,
      [{ type: 'SetCourseToPort', portId: 'istanbul' }],
      data,
    );
    expect(set).toContainEqual(expect.objectContaining({ type: 'CourseSet' }));
    let tackingTicks = 0;
    let settledTackTicks = 0;
    let switched = false;
    let previousSide = ship.tackSide;
    let arrived = false;
    for (let i = 0; i < 12000; i += 1) {
      const events = step(state, [], data);
      if (ship.tackSide !== 0) {
        tackingTicks += 1;
        if (previousSide !== 0 && previousSide !== ship.tackSide)
          switched = true;
        if (Math.abs(Math.abs(angleDifference(0, ship.heading)) - 50) < 0.01)
          settledTackTicks += 1;
      }
      previousSide = ship.tackSide;
      expect(isWater(realGrid, ship.x, ship.y)).toBe(true);
      if (events.some((event) => event.type === 'PortEntered')) {
        arrived = true;
        break;
      }
    }
    expect(tackingTicks).toBeGreaterThan(0);
    expect(settledTackTicks).toBeGreaterThan(0);
    expect(switched).toBe(true);
    expect(arrived).toBe(true);
  }, 120_000);

  it('changes tack at the 10 km cross-track limit on open water', () => {
    const state = atSea();
    const ship = state.player.ship;
    ship.sails = 2;
    const startX = ship.x;
    const target = { x: ship.x, y: ship.y - 150 };
    expect(
      step(state, [{ type: 'SetCourseToPoint', ...target }], baseData),
    ).toContainEqual(expect.objectContaining({ type: 'CourseSet' }));
    let firstSide: -1 | 0 | 1 = ship.tackSide;
    let switchOffset = 0;
    let arrived = false;
    for (let i = 0; i < 8000; i += 1) {
      const events = step(state, [], baseData);
      if (firstSide === 0 && ship.tackSide !== 0) firstSide = ship.tackSide;
      if (firstSide !== 0 && ship.tackSide === -firstSide && switchOffset === 0)
        switchOffset =
          Math.abs(ship.x - startX) * Math.cos((38 * Math.PI) / 180);
      if (events.some((event) => event.type === 'Arrived')) {
        arrived = true;
        break;
      }
    }
    expect(switchOffset).toBeGreaterThanOrEqual(9.8);
    expect(switchOffset).toBeLessThan(10.5);
    expect(arrived).toBe(true);
  });
});
