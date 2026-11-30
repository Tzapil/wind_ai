import { z } from 'zod';
import { signal } from '@preact/signals';

const positiveInteger = z.number().int().positive();
const anchor = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);

export const AssetEntrySchema = z
  .object({
    file: z
      .string()
      .regex(/^[a-z0-9._/-]+\.png$/)
      .refine((file) => !file.includes('..') && !file.startsWith('/')),
    width: positiveInteger,
    height: positiveInteger,
    anchor,
    frames: z
      .object({
        width: positiveInteger,
        height: positiveInteger,
        count: positiveInteger,
      })
      .optional(),
    nineSlice: z
      .tuple([
        z.number().int().nonnegative(),
        z.number().int().nonnegative(),
        z.number().int().nonnegative(),
        z.number().int().nonnegative(),
      ])
      .optional(),
  })
  .superRefine((entry, context) => {
    if (
      entry.frames &&
      (entry.frames.width * entry.frames.count !== entry.width ||
        entry.frames.height !== entry.height)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'frames must cover the image',
        path: ['frames'],
      });
    }
    if (
      entry.nineSlice &&
      (entry.nineSlice[0] + entry.nineSlice[2] >= entry.width ||
        entry.nineSlice[1] + entry.nineSlice[3] >= entry.height)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'nineSlice borders must fit inside the image',
        path: ['nineSlice'],
      });
    }
  });

export const AssetManifestSchema = z.record(
  z.string().regex(/^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/),
  AssetEntrySchema,
);
export type AssetEntry = z.infer<typeof AssetEntrySchema>;
export type AssetManifest = z.infer<typeof AssetManifestSchema>;

const FALLBACK_KEY = 'ui.missing.icon';
let manifest: AssetManifest | null = null;
export const manifestReady = signal(false);

export function setAssetManifest(value: unknown): void {
  const parsed = AssetManifestSchema.parse(value);
  if (!parsed[FALLBACK_KEY])
    throw new Error(`Missing fallback asset: ${FALLBACK_KEY}`);
  manifest = parsed;
  manifestReady.value = true;
}

export function assetKeys(): string[] {
  if (!manifest) throw new Error('Asset manifest is not loaded');
  return Object.keys(manifest);
}

/** Resolve an asset key for Phaser textures or Preact image sources. */
export function asset(key: string): AssetEntry & { key: string; url: string } {
  if (!manifest) throw new Error('Asset manifest is not loaded');
  let resolvedKey = key;
  let entry = manifest[key];
  if (!entry) {
    if (import.meta.env.DEV) throw new Error(`Unknown asset key: ${key}`);
    resolvedKey = FALLBACK_KEY;
    entry = manifest[FALLBACK_KEY];
  }
  if (!entry) throw new Error(`Missing fallback asset: ${FALLBACK_KEY}`);
  return {
    ...entry,
    key: resolvedKey,
    url: `${import.meta.env.BASE_URL}assets/${entry.file}`,
  };
}
