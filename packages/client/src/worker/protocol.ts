import { z } from 'zod';
import { commandSchema } from '@poputnogo-vetra/core';
import type { GameEvent, Modifier, SaveFile, WorldState } from '@poputnogo-vetra/core';

export const dataUrlsSchema = z.strictObject({
  goods: z.string().min(1),
  ports: z.string().min(1),
  ship: z.string().min(1),
  ships: z.string().min(1).optional(),
  wind: z.string().min(1),
  balance: z.string().min(1),
  skills: z.string().min(1),
  abilities: z.string().min(1),
  xpRules: z.string().min(1),
  population: z.string().min(1).optional(),
  navgrid: z.string().min(1),
});

/** Runtime validation for every main-to-worker message. */
export const workerRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('init'), dataUrls: dataUrlsSchema }),
  z.strictObject({
    type: z.literal('newGame'),
    seed: z.number().int().safe(),
    playerName: z.string().trim().min(1),
    shipName: z.string().trim().min(1).max(60).optional(),
  }),
  z.strictObject({ type: z.literal('load'), save: z.unknown() }),
  z.strictObject({ type: z.literal('cmd'), command: commandSchema }),
  z.strictObject({
    type: z.literal('control'),
    paused: z.boolean().optional(),
    timeScale: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(16), z.literal(64)]).optional(),
  }),
  z.strictObject({ type: z.literal('requestSave') }),
  z.strictObject({ type: z.literal('requestReplayPackage') }),
  z.strictObject({
    type: z.literal('debugView'),
    navgrid: z.boolean().optional(),
    paths: z.boolean().optional(),
  }),
]);

export type WorkerRequest = z.infer<typeof workerRequestSchema>;
export type DataUrls = z.infer<typeof dataUrlsSchema>;
export type DebugInfo = {
  hash: string;
  stepAvgMs: number;
  stepMaxMs: number;
  pathMs: number;
  navgrid: boolean;
  paths: boolean;
  speedStat?: { base: number; value: number; breakdown: Modifier[] };
  grid?: { cellKm: number; width: number; height: number; originX: number; originY: number; bits: Uint8Array };
};
export type ReplayPackage = {
  format: 'poputnogo-vetra-replay';
  seed: number;
  initialSave: SaveFile;
  commandLog: { tick: number; command: import('@poputnogo-vetra/core').Command }[];
  save: SaveFile;
  finalHash: string;
};

export type WorkerResponse =
  | { type: 'ready' }
  | {
      type: 'snapshot';
      tick: number;
      state: WorldState;
      events: GameEvent[];
      at: number;
    }
  | { type: 'saveData'; save: SaveFile }
  | { type: 'debugInfo'; info: DebugInfo }
  | { type: 'replayPackage'; bundle: ReplayPackage }
  | { type: 'error'; message: string };
