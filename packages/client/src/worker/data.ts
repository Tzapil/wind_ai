import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
  parseNavGrid,
} from '@poputnogo-vetra/core';
import type { GameData } from '@poputnogo-vetra/core';
import { z } from 'zod';
import type { DataUrls } from './protocol';

async function get(url: string, binary = false): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  return binary ? response.arrayBuffer() : response.json();
}

/** Fetches and validates the generated static data once inside the worker. */
export async function loadGameData(urls: DataUrls): Promise<GameData> {
  const [goods, ports, ship, wind, balance, navgrid] = await Promise.all([
    get(urls.goods),
    get(urls.ports),
    get(urls.ship),
    get(urls.wind),
    get(urls.balance),
    get(urls.navgrid, true),
  ]);
  if (!(navgrid instanceof ArrayBuffer))
    throw new Error('Invalid navgrid response');
  return {
    goods: z.array(GoodDefSchema).parse(goods),
    ports: z.array(PortDefSchema).parse(ports),
    ships: [ShipDefSchema.parse(ship)],
    wind: WindDefSchema.parse(wind),
    balance: BalanceSchema.parse(balance),
    nav: parseNavGrid(new Uint8Array(navgrid)),
  };
}
