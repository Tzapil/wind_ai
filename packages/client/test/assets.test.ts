import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AssetManifestSchema, asset, setAssetManifest } from '../src/assets/manifest';

const root = resolve(import.meta.dirname, '../../..');
const assetDir = resolve(root, 'packages/client/public/assets');

function digestAssets(): string {
  const hash = createHash('sha256');
  for (const file of readdirSync(assetDir).filter((name) => name.endsWith('.png') || name === 'manifest.json').sort()) {
    hash.update(file);
    hash.update(readFileSync(resolve(assetDir, file)));
  }
  return hash.digest('hex');
}

describe('placeholder assets', () => {
  it('generates byte-identical files from the same inputs', () => {
    execFileSync('node', ['tools/placeholder-art/index.mjs'], { cwd: root });
    const first = digestAssets();
    execFileSync('node', ['tools/placeholder-art/index.mjs'], { cwd: root });
    expect(digestAssets()).toBe(first);
  });

  it('rejects malformed frame metadata and unknown keys in development', () => {
    const manifest = JSON.parse(readFileSync(resolve(assetDir, 'manifest.json'), 'utf8')) as unknown;
    expect(AssetManifestSchema.safeParse(manifest).success).toBe(true);
    setAssetManifest(manifest);
    expect(asset('ship.tartana.top').frames).toEqual({ width: 64, height: 96, count: 3 });
    expect(() => asset('ship.unknown.top')).toThrow('Unknown asset key');
    vi.stubEnv('DEV', false);
    expect(asset('ship.unknown.top').key).toBe('ui.missing.icon');
    vi.unstubAllEnvs();
    expect(AssetManifestSchema.safeParse({ 'ship.bad': { file: 'bad.png', width: 32, height: 32, anchor: [0.5, 0.5], frames: { width: 16, height: 32, count: 3 } } }).success).toBe(false);
  });
});
