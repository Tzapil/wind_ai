import { expect, it } from 'vitest';
import { BalanceSchema, GoodDefSchema, PopulationDefSchema, PortDefSchema, ShipDefSchema, WindDefSchema, createWorld } from '@poputnogo-vetra/core';
import type { GameData } from '@poputnogo-vetra/core';
import { snapshotForClient } from '../src/worker/snapshot';
import goods from '../public/data/goods.json';
import ports from '../public/data/ports.json';
import ships from '../public/data/ships.json';
import wind from '../public/data/wind.json';
import balance from '../public/data/balance.json';
import population from '../../../data/population.json';

const data: GameData = {
  goods: goods.map((value) => GoodDefSchema.parse(value)),
  ports: ports.map((value) => PortDefSchema.parse(value)),
  ships: ships.map((value) => ShipDefSchema.parse(value)),
  wind: WindDefSchema.parse(wind), balance: BalanceSchema.parse(balance),
  population: PopulationDefSchema.parse(population),
  nav: { cellKm: 1, width: 1, height: 1, originX: 0, originY: 0,
    bits: new Uint8Array([1]) },
};

it('keeps near captains and ships while retaining far traders only in the worker world', () => {
  const state = createWorld(data, { seed: 3, playerName: 'Captain' });
  const agents = Object.values(state.agents);
  for (const agent of agents.slice(0, 30)) agent.lod = 'near';
  const near = agents[0]!;
  const view = snapshotForClient(state);
  expect(Object.keys(view.agents)).toHaveLength(30);
  expect(view.ships[near.shipId]).toBeDefined();
  expect(view.captains[near.captainId]).toBeDefined();
  expect(view.ships[state.captains[state.playerCaptainId]!.shipId!]).toBeDefined();
  expect(Object.keys(state.agents)).toHaveLength(agents.length);
  expect(new TextEncoder().encode(JSON.stringify(view)).length).toBeLessThanOrEqual(200_000);
});
