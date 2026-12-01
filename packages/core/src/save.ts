import { z } from 'zod';
import type { GameData, SaveFile, WorldState } from './types.js';
import { navFromShip, syncPlayerView } from './actors.js';
import { upgradeWorldState } from './migration.js';
import { seedStream } from './util/rng.js';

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

const statsSchema = z.strictObject({
  voyages: z.array(
    z.strictObject({
      fromPortId: z.string().min(1),
      toPortId: z.string().min(1).nullable(),
      tradeGoodId: z.string().min(1).optional(),
      startTick: nonnegative,
      endTick: nonnegative.nullable(),
      profit: integer,
    }),
  ),
  totalProfit: integer,
  tradesCount: nonnegative,
});

const captainSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(['player', 'named', 'generic']),
  nameKey: z.string().nullable(),
  name: z.string().min(1),
  portrait: z.record(z.string(), z.string()).nullable(),
  nationId: z.string().min(1),
  silver: nonnegative,
  shipId: z.string().min(1).nullable(),
  skills: z.record(z.string(), z.strictObject({ level: nonnegative, xp: nonnegative, master: z.boolean(), maxLevel: nonnegative })),
  sailedKm: finite.nonnegative(),
  abilities: z.array(z.string().min(1)),
  abilityPoints: nonnegative,
  fame: nonnegative,
  infamy: nonnegative,
  pirateFame: nonnegative,
  titleLevel: nonnegative,
  friendship: z.record(z.string(), integer),
  turnoverRemainder: z.record(z.string(), nonnegative),
  tradeFameVoyageIndex: integer.min(-1),
  tradeFameAwarded: nonnegative,
  donationWeek: integer.min(-1),
  donationPoints: nonnegative,
  health: nonnegative,
  energy: nonnegative.max(100),
  equipment: z.record(z.string(), z.string()),
  inventory: z.array(z.string()),
  location: playerSchema.shape.location,
  notes: playerSchema.shape.notes,
  stats: statsSchema,
  modVersion: nonnegative,
});

const actorShipV7Schema = shipSchema.extend({
  id: z.string().min(1),
  ownerId: z.string().min(1),
  refitLevel: nonnegative.max(5),
  nav: shipSchema.pick({
    x: true, y: true, heading: true, speedKn: true,
    sails: true, anchored: true, steer: true, route: true,
    routePortId: true, routeLegStart: true, tackSide: true, aground: true,
  }),
  slots: z.record(z.string(), z.string()),
  ammo: z.record(z.string(), nonnegative),
  combatZoneId: z.string().nullable(),
  timeScale: finite.positive(),
  paint: z.strictObject({ hull: z.string(), sails: z.string() }).nullable(),
  modVersion: nonnegative,
});
const actorShipSchema = actorShipV7Schema.extend({
  name: z.string().max(60),
  xp: z.strictObject({ maneuverability: nonnegative, armament: nonnegative, construction: nonnegative }),
});
const agentSchema = z.strictObject({
  id: z.string().min(1),
  role: z.literal('trader'),
  captainId: z.string().min(1),
  shipId: z.string().min(1),
  homePortId: z.string().min(1),
  lod: z.enum(['far', 'near']),
  far: z.strictObject({ path: z.array(point), seg: nonnegative,
    segProgressKm: finite.nonnegative(), avgSpeedKn: finite.nonnegative() }).nullable(),
  plan: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('idle') }),
    z.strictObject({ kind: z.literal('trade'), destinationPortId: z.string().min(1) }),
  ]),
  behavior: z.literal('sail'),
  spawnedAtTick: nonnegative,
  lastLodTick: nonnegative,
});

/** Shape of the current JSON-compatible simulation state. */
export const WorldStateSchema = z.strictObject({
  schemaVersion: z.literal(11),
  seed: integer,
  tick: nonnegative,
  rng: z.strictObject({ wind: rng, market: rng, misc: rng, agents: rng }),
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
  captains: z.record(z.string(), captainSchema),
  ships: z.record(z.string(), actorShipSchema),
  agents: z.record(z.string(), agentSchema),
  traffic: z.record(z.string(), finite.nonnegative()),
  playerCaptainId: z.string().min(1),
  nextId: integer.positive(),
  goals: z.strictObject({ pinnaceSavingsReached: z.boolean() }),
  stats: statsSchema,
}) satisfies z.ZodType<WorldState>;

const worldV10Schema = WorldStateSchema.extend({
  schemaVersion: z.literal(10),
  agents: z.record(z.string(), agentSchema.omit({ lastLodTick: true })),
});
const worldV9Schema = worldV10Schema.omit({ traffic: true }).extend({
  schemaVersion: z.literal(9),
});
const worldV8Schema = worldV9Schema.omit({ rng: true, agents: true }).extend({
  schemaVersion: z.literal(8),
  rng: z.strictObject({ wind: rng, market: rng, misc: rng }),
});
const worldV7Schema = worldV8Schema.extend({
  schemaVersion: z.literal(7),
  ships: z.record(z.string(), z.union([actorShipV7Schema, actorShipSchema])),
});
const worldV6Schema = worldV7Schema.extend({ schemaVersion: z.literal(6) });
const worldV5Schema = worldV7Schema.extend({
  schemaVersion: z.literal(5),
  captains: z.record(z.string(), captainSchema.omit({
    turnoverRemainder: true, tradeFameVoyageIndex: true, tradeFameAwarded: true,
    donationWeek: true, donationPoints: true,
  })),
});
const worldV3Schema = worldV5Schema.omit({
  captains: true,
  ships: true,
  playerCaptainId: true,
  nextId: true,
}).extend({ schemaVersion: z.literal(3) });
const worldV4Schema = worldV5Schema.extend({
  schemaVersion: z.literal(4),
  captains: z.record(z.string(), captainSchema.omit({
    sailedKm: true, turnoverRemainder: true, tradeFameVoyageIndex: true,
    tradeFameAwarded: true, donationWeek: true, donationPoints: true,
  }).extend({
    skills: z.record(z.string(), z.strictObject({ level: nonnegative, xp: nonnegative, master: z.boolean() })),
  })),
});
const shipV2Schema = shipSchema.omit({ provisionsExhausted: true });
const shipV1Schema = shipV2Schema.omit({ routeLegStart: true, tackSide: true });
const worldV2Schema = z.strictObject({
  ...worldV3Schema.shape,
  schemaVersion: z.literal(2),
  player: z.strictObject({ ...playerSchema.shape, ship: shipV2Schema }),
});
const worldV1Schema = z.strictObject({
  ...worldV3Schema.shape,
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
  const playerCaptain = state.captains[state.playerCaptainId];
  if (!playerCaptain || playerCaptain.kind !== 'player' || !playerCaptain.shipId)
    throw new SaveError('Invalid save: missing player captain or ship');
  if (state.ships[playerCaptain.shipId]?.ownerId !== playerCaptain.id)
    throw new SaveError('Invalid save: player ship reference');
  for (const [id, captain] of Object.entries(state.captains)) {
    if (captain.id !== id || (captain.shipId && state.ships[captain.shipId]?.ownerId !== id))
      throw new SaveError('Invalid save: captain ship reference');
    if (captain.location.kind === 'port' && !ports.has(captain.location.portId))
      throw new SaveError('Invalid save: unknown captain port');
    for (const [portId, note] of Object.entries(captain.notes))
      if (!ports.has(portId) || Object.keys(note.goods).some((goodId) => !goods.has(goodId)))
        throw new SaveError('Invalid save: unknown price note reference');
  }
  for (const [id, ship] of Object.entries(state.ships)) {
    if (ship.id !== id || !state.captains[ship.ownerId])
      throw new SaveError('Invalid save: ship owner reference');
    if (!data.ships.some((def) => def.id === ship.typeId))
      throw new SaveError('Invalid save: unknown ship');
    if (ship.routePortId && !ports.has(ship.routePortId))
      throw new SaveError('Invalid save: unknown route port');
    for (const lot of ship.cargo)
      if (!goods.has(lot.goodId) || !ports.has(lot.originPortId))
        throw new SaveError('Invalid save: unknown cargo reference');
  }
  for (const [id, agent] of Object.entries(state.agents)) {
    if (agent.id !== id || !ports.has(agent.homePortId) ||
      (agent.plan.kind === 'trade' && !ports.has(agent.plan.destinationPortId)) ||
      state.captains[agent.captainId]?.shipId !== agent.shipId ||
      state.ships[agent.shipId]?.ownerId !== agent.captainId)
      throw new SaveError('Invalid save: agent reference');
  }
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

const migrations: readonly ((state: unknown, data: GameData) => unknown)[] = [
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
  (value) => {
    const state = parse(worldV3Schema, value, 'state v3');
    return upgradeWorldState(state);
  },
  (value) => {
    if ((value as { schemaVersion?: number }).schemaVersion === 6) return value;
    const state = parse(worldV4Schema, value, 'state v4');
    return upgradeWorldState(state);
  },
  (value) => (value as { schemaVersion?: number }).schemaVersion === 6
    ? value : upgradeWorldState(parse(worldV5Schema, value, 'state v5')),
  (value, data) => {
    const state = parse(worldV6Schema, value, 'state v6');
    const portIds = new Set(data.ports.map((port) => port.id));
    const goodIds = new Set(data.goods.map((good) => good.id));
    for (const [id, port] of Object.entries(state.ports)) {
      if (!portIds.has(id) || Object.keys(port.market).some((goodId) => !goodIds.has(goodId))) {
        throw new SaveError('Invalid save: unknown market reference');
      }
    }
    const ports = Object.fromEntries(data.ports.map((port) => [port.id, {
      market: Object.fromEntries(data.goods.map((good) => [good.id,
        state.ports[port.id]?.market[good.id] ?? {
          stock: port.market[good.id]!.target,
          target: port.market[good.id]!.target,
          history: [],
        },
      ])),
    }]));
    return { ...state, schemaVersion: 7, ports };
  },
  (value) => {
    const state = parse(worldV7Schema, value, 'state v7');
    return { ...state, schemaVersion: 8, ships: Object.fromEntries(
      Object.entries(state.ships).map(([id, ship]) => [id, {
        ...ship,
        name: '',
        xp: { maneuverability: 0, armament: 0, construction: 0 },
      }]),
    ) };
  },
  (value) => {
    const state = parse(worldV8Schema, value, 'state v8');
    return { ...state, schemaVersion: 9, rng: { ...state.rng, agents: seedStream(state.seed, 'agents') }, agents: {} };
  },
  (value) => {
    const state = parse(worldV9Schema, value, 'state v9');
    return { ...state, schemaVersion: 10, traffic: {} };
  },
  (value) => {
    const state = parse(worldV10Schema, value, 'state v10');
    return { ...state, schemaVersion: 11, agents: Object.fromEntries(
      Object.entries(state.agents).map(([id, agent]) => [id, {
        ...agent, lastLodTick: 0,
      }]),
    ) };
  },
];

/** Creates a detached save; the client replaces savedAt when writing it. */
export function serialize(state: WorldState): SaveFile {
  const captain = state.captains[state.playerCaptainId];
  const ship = captain?.shipId ? state.ships[captain.shipId] : undefined;
  if (!captain || !ship) throw new SaveError('Invalid save: missing player actor');
  const snapshot = parse(WorldStateSchema, {
    ...state,
    captains: {
      ...state.captains,
      [captain.id]: {
        ...captain,
        name: state.player.name,
        silver: state.player.silver,
        location: state.player.location,
        notes: state.player.notes,
        stats: state.stats,
      },
    },
    ships: {
      ...state.ships,
      [ship.id]: { ...ship, ...state.player.ship, nav: navFromShip(state.player.ship) },
    },
  }, 'state');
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
    state = migrations[version]!(state, data);
  const loaded = parse(WorldStateSchema, state, 'state');
  if (loaded.seed !== envelope.seed)
    throw new SaveError('Invalid save: seed does not match state');
  validateReferences(loaded, data);
  syncPlayerView(loaded, 'fromActors');
  return loaded;
}
