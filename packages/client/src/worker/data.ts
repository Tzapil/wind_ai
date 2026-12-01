import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
  SkillDefSchema,
  AbilityDefSchema,
  XpRuleSchema,
  PopulationDefSchema,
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
  const [goods, ports, ship, ships, wind, balance, skills, abilities, xpRules, population, navgrid] = await Promise.all([
    get(urls.goods),
    get(urls.ports),
    get(urls.ship),
    urls.ships ? get(urls.ships) : Promise.resolve(null),
    get(urls.wind),
    get(urls.balance),
    get(urls.skills),
    get(urls.abilities),
    get(urls.xpRules),
    urls.population ? get(urls.population) : Promise.resolve(null),
    get(urls.navgrid, true),
  ]);
  if (!(navgrid instanceof ArrayBuffer))
    throw new Error('Invalid navgrid response');
  return {
    goods: z.array(GoodDefSchema).parse(goods),
    ports: z.array(PortDefSchema).parse(ports),
    ships: ships ? z.array(ShipDefSchema).parse(ships) : [ShipDefSchema.parse(ship)],
    wind: WindDefSchema.parse(wind),
    balance: BalanceSchema.parse(balance),
    skills: z.array(SkillDefSchema).parse(skills),
    abilities: z.array(AbilityDefSchema).parse(abilities),
    xpRules: z.array(XpRuleSchema).parse(xpRules),
    ...(population ? { population: PopulationDefSchema.parse(population) } : {}),
    nav: parseNavGrid(new Uint8Array(navgrid)),
  };
}
