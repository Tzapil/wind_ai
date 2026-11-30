import { resolve } from 'node:path';
import { readCsv } from './csv.mjs';

const number = (value, file, field) => {
  if (value === '' || !Number.isFinite(Number(value))) {
    throw new Error(`${file}: invalid ${field}: ${value}`);
  }
  return Number(value);
};

const json = (value, file, field) => {
  try { return JSON.parse(value); }
  catch { throw new Error(`${file}: invalid JSON in ${field}`); }
};

const boolean = (value, file, field) => {
  if (value !== 'true' && value !== 'false') {
    throw new Error(`${file}: invalid ${field}: ${value}`);
  }
  return value === 'true';
};

/** Load authored tables, expanding unspecified markets to neutral stock. */
export async function loadTables(dataDir, marketTargets) {
  const table = async (name, columns) => {
    const rows = await readCsv(resolve(dataDir, 'tables', `${name}.csv`));
    if (rows.length && Object.keys(rows[0]).join(',') !== columns.join(',')) {
      throw new Error(`${name}.csv: expected columns ${columns.join(',')}`);
    }
    return rows;
  };
  const [goodRows, portRows, marketRows, shipRows, skillRows] = await Promise.all([
    table('goods', ['id', 'category', 'basePrice', 'weight']),
    table('ports', ['id', 'lat', 'lon', 'nation', 'provisionPrice', 'crewHirePrice']),
    table('markets', ['portId', 'goodId', 'role', 'target']),
    table('ship', ['id', 'vmaxKn', 'hold', 'crewMin', 'crewMax', 'turnDegPerTick', 'hull', 'sailHp', 'gunsPerSide', 'armor', 'tier', 'price', 'navigation', 'shipyards']),
    table('skills', ['id', 'startsUnlocked', 'teachers', 'apprenticeCap', 'masterCap', 'perLevel', 'abilities']),
  ]);
  const goods = goodRows.map((row) => ({
    id: row.id,
    category: number(row.category, 'goods.csv', 'category'),
    basePrice: number(row.basePrice, 'goods.csv', 'basePrice'),
    weight: number(row.weight, 'goods.csv', 'weight'),
  }));
  const ports = portRows.map((row) => ({
    id: row.id,
    lat: number(row.lat, 'ports.csv', 'lat'),
    lon: number(row.lon, 'ports.csv', 'lon'),
    nation: row.nation,
    provisionPrice: number(row.provisionPrice, 'ports.csv', 'provisionPrice'),
    crewHirePrice: number(row.crewHirePrice, 'ports.csv', 'crewHirePrice'),
    market: Object.fromEntries(goods.map((good) => [good.id, {
      role: 'neutral', target: marketTargets.neutral, sells: false,
    }])),
  }));
  const portById = new Map(ports.map((port) => [port.id, port]));
  const goodIds = new Set(goods.map((good) => good.id));
  const seenMarkets = new Set();
  for (const row of marketRows) {
    const key = `${row.portId}/${row.goodId}`;
    if (seenMarkets.has(key)) throw new Error(`markets.csv: duplicate ${key}`);
    seenMarkets.add(key);
    const port = portById.get(row.portId);
    if (!port || !goodIds.has(row.goodId)) throw new Error(`markets.csv: unknown ${key}`);
    if (!['producer', 'consumer', 'transit'].includes(row.role)) {
      throw new Error(`markets.csv: invalid role for ${key}: ${row.role}`);
    }
    port.market[row.goodId] = {
      role: row.role === 'transit' ? 'neutral' : row.role,
      target: row.target === '' ? (row.role === 'producer' ? marketTargets.producer : row.role === 'consumer' ? marketTargets.consumer : marketTargets.neutral)
        : number(row.target, 'markets.csv', `target for ${key}`),
      sells: row.role !== 'consumer',
    };
  }
  if (shipRows.length !== 4 || shipRows[0]?.id !== 'tartane')
    throw new Error('ship.csv: expected tartane and three T1 ships');
  const ships = shipRows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key, key === 'id' ? value : key === 'shipyards' ? json(value, 'ship.csv', key) : number(value, 'ship.csv', key),
  ])));
  const ship = ships[0];
  const skills = skillRows.map((row) => ({
    id: row.id,
    startsUnlocked: boolean(row.startsUnlocked, 'skills.csv', 'startsUnlocked'),
    teachers: json(row.teachers, 'skills.csv', 'teachers'),
    apprenticeCap: number(row.apprenticeCap, 'skills.csv', 'apprenticeCap'),
    masterCap: number(row.masterCap, 'skills.csv', 'masterCap'),
    perLevel: json(row.perLevel, 'skills.csv', 'perLevel'),
    abilities: json(row.abilities, 'skills.csv', 'abilities'),
  }));
  return { goods, ports, ship, ships, skills };
}
