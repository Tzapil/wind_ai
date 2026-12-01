import { readFile, writeFile, mkdir, access, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import process from 'node:process';
import {
  SourceGameDataSchema,
  PortDefSchema,
  WindDefSchema,
} from '../../packages/core/src/data/schemas.ts';
import { AssetManifestSchema } from '../../packages/client/src/assets/manifest.ts';
import { loadTables } from './tables.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dataDir = resolve(root, 'data');
const outputDir = resolve(root, 'packages/client/public/data');
const assetDir = resolve(root, 'packages/client/public/assets');

async function validateAssets(source) {
  const manifest = check(AssetManifestSchema, await readJson(resolve(assetDir, 'manifest.json')), 'assets/manifest.json');
  const required = [
    'ship.tartana.top', 'port.marker', 'ui.anchor.icon', 'ui.frame.panel',
    'ui.frame.button', 'map.paper.texture', 'ui.missing.icon',
    ...source.goods.map((good) => `good.${good.id}.icon`),
    ...source.ports.map((port) => `port.${port.id}.bg`),
  ];
  const sourceFiles = await readdir(resolve(root, 'packages/client/src'), { recursive: true });
  for (const file of sourceFiles.filter((name) => /\.(ts|tsx)$/.test(name))) {
    const code = await readFile(resolve(root, 'packages/client/src', file), 'utf8');
    for (const match of code.matchAll(/\basset\s*\(\s*['"]([a-z0-9.]+)['"]\s*\)/g)) required.push(match[1]);
  }
  function collectDataKeys(value) {
    if (Array.isArray(value)) {
      for (const item of value) collectDataKeys(item);
    } else if (value && typeof value === 'object') {
      for (const [name, nested] of Object.entries(value)) {
        if ((name === 'asset' || name === 'assetKey') && typeof nested === 'string') required.push(nested);
        else collectDataKeys(nested);
      }
    }
  }
  collectDataKeys(source);
  for (const key of new Set(required)) {
    if (!manifest[key]) throw new Error(`assets/manifest.json: missing referenced key ${key}`);
  }
  for (const [key, entry] of Object.entries(manifest)) {
    let bytes;
    try { bytes = await readFile(resolve(assetDir, entry.file)); }
    catch { throw new Error(`assets/manifest.json: missing file for ${key}: ${entry.file}`); }
    if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || bytes.readUInt32BE(16) !== entry.width || bytes.readUInt32BE(20) !== entry.height) {
      throw new Error(`assets/manifest.json: PNG size mismatch for ${key}`);
    }
  }
}

async function readJson(path) {
  let raw;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`${path}: invalid JSON: ${error.message}`, {
      cause: error,
    });
  }
}

function check(schema, value, file) {
  const result = schema.safeParse(value);
  if (!result.success) {
    const details = result.error.issues.map((issue) => {
      const [section, ...rest] = issue.path;
      const location =
        file === 'data' && typeof section === 'string'
          ? `data/${section}.json${rest.length ? `.${rest.join('.')}` : ''}`
          : `${file}${issue.path.length ? `.${issue.path.join('.')}` : ''}`;
      return `${location}: ${issue.message}`;
    });
    throw new Error(details.join('\n'));
  }
  return result.data;
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function mergePorts(ports, geo) {
  if (!geo || typeof geo !== 'object' || Array.isArray(geo)) {
    throw new Error(
      'data/generated/ports.geo.json: expected object keyed by port id',
    );
  }
  const ids = new Set(ports.map((port) => port.id));
  for (const key of Object.keys(geo)) {
    if (!ids.has(key))
      throw new Error(`data/generated/ports.geo.json.${key}: unknown port`);
  }
  return ports.map((port, index) => {
    const merged = { ...port, ...geo[port.id] };
    return check(PortDefSchema, merged, `data/ports.json[${index}]`);
  });
}

function mergeWind(wind, geo) {
  if (!geo || typeof geo !== 'object' || Array.isArray(geo)) {
    throw new Error(
      'data/generated/wind.geo.json: expected object keyed by region id',
    );
  }
  const ids = new Set(wind.regions.map((region) => region.id));
  for (const key of Object.keys(geo)) {
    if (!ids.has(key))
      throw new Error(`data/generated/wind.geo.json.${key}: unknown region`);
  }
  const regions = wind.regions.map((region) => ({
    ...region,
    ...geo[region.id],
  }));
  return check(WindDefSchema, { ...wind, regions }, 'data/wind.json');
}

async function build() {
  const names = ['goods', 'ports', 'ship', 'ships', 'wind', 'balance', 'skills', 'abilities', 'xpRules', 'population'];
  const jsonRaw = Object.fromEntries(
    await Promise.all(
      ['wind', 'balance', 'abilities', 'xpRules', 'population'].map(async (name) => [
        name,
        await readJson(resolve(dataDir, `${name === 'xpRules' ? 'xp-rules' : name}.json`)),
      ]),
    ),
  );
  const raw = { ...jsonRaw, ...await loadTables(dataDir, jsonRaw.balance.marketTargets) };
  const source = check(SourceGameDataSchema, raw, 'data');
  if (source.goods.length !== 24 || source.ports.length !== 13) {
    throw new Error(`content: expected 24 goods and 13 ports, got ${source.goods.length} and ${source.ports.length}`);
  }
  for (const port of source.ports) {
    const sellCount = Object.values(port.market).filter((entry) => entry.sells).length;
    if (sellCount < 3 || sellCount > 6) {
      throw new Error(`content: ${port.id} sells ${sellCount} goods; expected 3–6`);
    }
  }
  for (const good of source.goods) {
    if (!source.ports.some((port) => port.market[good.id]?.role === 'producer')) {
      throw new Error(`content: ${good.id} has no producer`);
    }
  }
  await validateAssets(source);

  const [goodNames, portNames, shipNames] = await Promise.all([
    readJson(resolve(root, 'packages/client/locales/ru/goods.json')),
    readJson(resolve(root, 'packages/client/locales/ru/ports.json')),
    readJson(resolve(root, 'packages/client/locales/ru/ui.json')),
  ]);
  for (const good of source.goods) {
    if (typeof goodNames[`goods.${good.id}.name`] !== 'string') {
      throw new Error(
        `packages/client/locales/ru/goods.json: missing goods.${good.id}.name`,
      );
    }
  }
  for (const port of source.ports) {
    if (typeof portNames[`ports.${port.id}.name`] !== 'string') {
      throw new Error(
        `packages/client/locales/ru/ports.json: missing ports.${port.id}.name`,
      );
    }
  }
  for (const ship of source.ships) {
    if (typeof shipNames[`ui.shipyard.type.${ship.id}`] !== 'string') {
      throw new Error(`packages/client/locales/ru/ui.json: missing ui.shipyard.type.${ship.id}`);
    }
  }

  const portGeoPath = resolve(dataDir, 'generated/ports.geo.json');
  const windGeoPath = resolve(dataDir, 'generated/wind.geo.json');
  const havePortGeo = await exists(portGeoPath);
  const haveWindGeo = await exists(windGeoPath);
  const requireGenerated =
    process.argv.includes('--require-generated') ||
    (await exists(resolve(outputDir, 'navgrid.bin')));
  if (havePortGeo !== haveWindGeo) {
    throw new Error(
      'data/generated: both ports.geo.json and wind.geo.json are required together',
    );
  }
  if (!havePortGeo && requireGenerated) {
    throw new Error('data/generated: map files missing; run pnpm map:build');
  }

  const output = { ...source };
  if (havePortGeo) {
    output.ports = mergePorts(source.ports, await readJson(portGeoPath));
    output.wind = mergeWind(source.wind, await readJson(windGeoPath));
  } else {
    process.stderr.write(
      'Warning: map files missing; run pnpm map:build. Geographic merge skipped.\n',
    );
  }
  if (process.argv.includes('--check')) {
    process.stdout.write('Content tables, references, localization and assets valid.\n');
    return;
  }
  await mkdir(outputDir, { recursive: true });
  for (const name of ['goods', 'ports', 'ship', 'ships', 'skills']) {
    await writeFile(resolve(dataDir, `${name}.json`), `${JSON.stringify(source[name], null, 2)}\n`);
  }
  for (const name of names) {
    await writeFile(
      resolve(outputDir, `${name === 'xpRules' ? 'xp-rules' : name}.json`),
      `${JSON.stringify(output[name], null, 2)}\n`,
    );
  }
  process.stdout.write('Game data validated and copied.\n');
}

build().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
