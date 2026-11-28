import { z } from 'zod';
import type { GameData, SaveFile, WorldState } from './types.js';

const integer = z.number().int().safe();
const nonnegative = integer.nonnegative();
const finite = z.number().finite();
const point = z.strictObject({ x: finite, y: finite });
const rng = z.tuple([integer, integer, integer, integer]);

const shipSchema = z.strictObject({
  typeId: z.string().min(1),
  x: finite,
  y: finite,
  heading: finite,
  speedKn: finite.nonnegative(),
  sails: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  anchored: z.boolean(),
  steer: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  route: z.array(point),
  routePortId: z.string().min(1).nullable(),
  routeLegStart: point.nullable(),
  tackSide: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  aground: z.boolean(),
  crew: nonnegative,
  morale: nonnegative.max(100),
  provisions: nonnegative,
  provisionAcc: finite.nonnegative(),
  provisionsExhausted: z.boolean(),
  starvingDays: nonnegative,
  cargo: z.array(
    z.strictObject({
      goodId: z.string().min(1),
      qty: nonnegative,
      originPortId: z.string().min(1),
      totalCost: nonnegative,
    }),
  ),
  hull: nonnegative,
  sailHp: nonnegative,
});

const playerSchema = z.strictObject({
  name: z.string().min(1),
  silver: nonnegative,
  location: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('port'), portId: z.string().min(1) }),
    z.strictObject({ kind: z.literal('sea') }),
  ]),
  ship: shipSchema,
  notes: z.record(
    z.string(),
    z.strictObject({
      seenAtTick: nonnegative,
      goods: z.record(
        z.string(),
        z.strictObject({
          buy: nonnegative.nullable(),
          sell: nonnegative,
        }),
      ),
    }),
  ),
});

/** Shape of the current JSON-compatible simulation state. */
export const WorldStateSchema = z.strictObject({
  schemaVersion: z.literal(3),
  seed: integer,
  tick: nonnegative,
  rng: z.strictObject({ wind: rng, market: rng, misc: rng }),
  wind: z.strictObject({
    regions: z.record(
      z.string(),
      z.strictObject({
        fromDeg: finite,
        targetFromDeg: finite,
        transitionLeft: nonnegative,
        nextChangeDay: nonnegative,
      }),
    ),
  }),
  ports: z.record(
    z.string(),
    z.strictObject({
      market: z.record(
        z.string(),
        z.strictObject({
          stock: nonnegative,
          target: nonnegative,
          history: z.array(nonnegative),
        }),
      ),
    }),
  ),
  player: playerSchema,
  goals: z.strictObject({ pinnaceSavingsReached: z.boolean() }),
  stats: z.strictObject({
    voyages: z.array(
      z.strictObject({
        fromPortId: z.string().min(1),
        toPortId: z.string().min(1).nullable(),
        startTick: nonnegative,
        endTick: nonnegative.nullable(),
        profit: integer,
      }),
    ),
    totalProfit: integer,
    tradesCount: nonnegative,
  }),
}) satisfies z.ZodType<WorldState>;

const shipV2Schema = shipSchema.omit({ provisionsExhausted: true });
const shipV1Schema = shipV2Schema.omit({ routeLegStart: true, tackSide: true });
const worldV2Schema = z.strictObject({
  ...WorldStateSchema.shape,
  schemaVersion: z.literal(2),
  player: z.strictObject({ ...playerSchema.shape, ship: shipV2Schema }),
});
const worldV1Schema = z.strictObject({
  ...WorldStateSchema.shape,
  schemaVersion: z.literal(1),
  player: z.strictObject({ ...playerSchema.shape, ship: shipV1Schema }),
});
const worldV0Schema = z.strictObject({
  ...worldV1Schema.omit({ goals: true }).shape,
  schemaVersion: z.literal(0),
});

const envelopeSchema = z.strictObject({
  format: z.literal('poputnogo-vetra-save'),
  schemaVersion: nonnegative,
  gameVersion: z.string().min(1),
  savedAt: z.iso.datetime(),
  seed: integer,
  state: z.unknown(),
});

const GAME_VERSION = '0.0.0';
const UNDATED_SAVE = '1970-01-01T00:00:00.000Z';

/** A save has a readable error suitable for a load failure message. */
export class SaveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SaveError';
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.') || 'root';
    throw new SaveError(
      `Invalid save ${label} at ${path}: ${issue?.message ?? 'unknown error'}`,
    );
  }
  return result.data;
}

function validateReferences(state: WorldState, data: GameData): void {
  const ports = new Set(data.ports.map((port) => port.id));
  const goods = new Set(data.goods.map((good) => good.id));
  const regions = new Set(data.wind.regions.map((region) => region.id));
  if (!data.ships.some((ship) => ship.id === state.player.ship.typeId))
    throw new SaveError('Invalid save: unknown ship');
  if (
    state.player.location.kind === 'port' &&
    !ports.has(state.player.location.portId)
  )
    throw new SaveError('Invalid save: unknown current port');
  if (
    state.player.ship.routePortId !== null &&
    !ports.has(state.player.ship.routePortId)
  )
    throw new SaveError('Invalid save: unknown route port');
  for (const lot of state.player.ship.cargo)
    if (!goods.has(lot.goodId) || !ports.has(lot.originPortId))
      throw new SaveError('Invalid save: unknown cargo reference');
  for (const voyage of state.stats.voyages)
    if (
      !ports.has(voyage.fromPortId) ||
      (voyage.toPortId !== null && !ports.has(voyage.toPortId))
    )
      throw new SaveError('Invalid save: unknown voyage port');
  for (const portId of Object.keys(state.player.notes))
    if (
      !ports.has(portId) ||
      Object.keys(state.player.notes[portId]!.goods).some(
        (goodId) => !goods.has(goodId),
      )
    )
      throw new SaveError('Invalid save: unknown price note reference');
  if (
    Object.keys(state.wind.regions).length !== regions.size ||
    Object.keys(state.wind.regions).some((id) => !regions.has(id))
  )
    throw new SaveError('Invalid save: wind regions do not match game data');
  if (
    Object.keys(state.ports).length !== ports.size ||
    Object.keys(state.ports).some((id) => !ports.has(id))
  )
    throw new SaveError('Invalid save: ports do not match game data');
  for (const port of Object.values(state.ports))
    if (
      Object.keys(port.market).length !== goods.size ||
      Object.keys(port.market).some((id) => !goods.has(id))
    )
      throw new SaveError('Invalid save: market goods do not match game data');
}

const migrations: readonly ((state: unknown) => unknown)[] = [
  (value) => {
    const state = parse(worldV0Schema, value, 'state v0');
    return {
      ...state,
      schemaVersion: 1,
      goals: { pinnaceSavingsReached: false },
    };
  },
  (value) => {
    const state = parse(worldV1Schema, value, 'state v1');
    const ship = state.player.ship;
    return {
      ...state,
      schemaVersion: 2,
      player: {
        ...state.player,
        ship: {
          ...ship,
          routeLegStart: ship.route.length ? { x: ship.x, y: ship.y } : null,
          tackSide: 0,
        },
      },
    };
  },
  (value) => {
    const state = parse(worldV2Schema, value, 'state v2');
    return {
      ...state,
      schemaVersion: 3,
      player: {
        ...state.player,
        ship: { ...state.player.ship, provisionsExhausted: false },
      },
    };
  },
];

/** Creates a detached save; the client replaces savedAt when writing it. */
export function serialize(state: WorldState): SaveFile {
  const snapshot = parse(WorldStateSchema, state, 'state');
  return {
    format: 'poputnogo-vetra-save',
    schemaVersion: snapshot.schemaVersion,
    gameVersion: GAME_VERSION,
    savedAt: UNDATED_SAVE,
    seed: snapshot.seed,
    state: snapshot,
  };
}

/** Validates and migrates a save without mutating the source object. */
export function deserialize(file: unknown, data: GameData): WorldState {
  const envelope = parse(envelopeSchema, file, 'header');
  if (envelope.schemaVersion > migrations.length)
    throw new SaveError(`Unsupported save version ${envelope.schemaVersion}`);
  let state: unknown = envelope.state;
  for (
    let version = envelope.schemaVersion;
    version < migrations.length;
    version += 1
  )
    state = migrations[version]!(state);
  const loaded = parse(WorldStateSchema, state, 'state');
  if (loaded.seed !== envelope.seed)
    throw new SaveError('Invalid save: seed does not match state');
  validateReferences(loaded, data);
  return loaded;
}
