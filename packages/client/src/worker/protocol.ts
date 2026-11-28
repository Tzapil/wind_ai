import { z } from 'zod';
import { commandSchema } from '@poputnogo-vetra/core';
import type { GameEvent, SaveFile, WorldState } from '@poputnogo-vetra/core';

export const dataUrlsSchema = z.strictObject({
  goods: z.string().min(1),
  ports: z.string().min(1),
  ship: z.string().min(1),
  wind: z.string().min(1),
  balance: z.string().min(1),
  navgrid: z.string().min(1),
});

/** Runtime validation for every main-to-worker message. */
export const workerRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('init'), dataUrls: dataUrlsSchema }),
  z.strictObject({
    type: z.literal('newGame'),
    seed: z.number().int().safe(),
    playerName: z.string().trim().min(1),
  }),
  z.strictObject({ type: z.literal('load'), save: z.unknown() }),
  z.strictObject({ type: z.literal('cmd'), command: commandSchema }),
  z.strictObject({
    type: z.literal('control'),
    paused: z.boolean().optional(),
    timeScale: z.union([z.literal(1), z.literal(2), z.literal(4)]).optional(),
  }),
  z.strictObject({ type: z.literal('requestSave') }),
  z.strictObject({
    type: z.literal('debugView'),
    navgrid: z.boolean().optional(),
    paths: z.boolean().optional(),
  }),
]);

export type WorkerRequest = z.infer<typeof workerRequestSchema>;
export type DataUrls = z.infer<typeof dataUrlsSchema>;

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
  | { type: 'error'; message: string };
