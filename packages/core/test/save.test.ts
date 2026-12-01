import { describe, expect, it } from 'vitest';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
} from '../src/data/schemas.js';
import { deserialize, SaveError, serialize } from '../src/save.js';
import { createWorld } from '../src/world.js';
import { step } from '../src/step.js';
import { hashState } from '../src/util/hash.js';
import type { GameData } from '../src/types.js';
import goods from '../../client/public/data/goods.json';
import ports from '../../client/public/data/ports.json';
import ship from '../../client/public/data/ship.json';
import wind from '../../client/public/data/wind.json';
import balance from '../../client/public/data/balance.json';
import v0Save from './golden-saves/v0.json';

const data: GameData = {
  goods: goods.map((value) => GoodDefSchema.parse(value)),
  ports: ports.map((value) => PortDefSchema.parse(value)),
  ships: [ShipDefSchema.parse(ship)],
  wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance),
  nav: {
    cellKm: 1,
    width: 1,
    height: 1,
    originX: 0,
    originY: 0,
    bits: new Uint8Array([1]),
  },
};

describe('core saves', () => {
  it('round trips a running world without changing the source or hash', () => {
    const world = createWorld(data, { seed: 31, playerName: 'Captain' });
    step(world, [{ type: 'BuyGoods', goodId: 'wine', qty: 5 }], data);
    for (let i = 0; i < 400; i += 1) step(world, [], data);
    const before = hashState(world);
    const file = serialize(world);
    expect(file.schemaVersion).toBe(11);
    expect(file.seed).toBe(world.seed);
    expect(file.savedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(hashState(deserialize(JSON.parse(JSON.stringify(file)), data))).toBe(
      before,
    );
    expect(hashState(world)).toBe(before);
    expect(file.state).not.toBe(world);
  });

  it('migrates the committed version 0 sample through every version', () => {
    const loaded = deserialize(v0Save, data);
    expect(loaded.schemaVersion).toBe(11);
    expect(Object.keys(loaded.ports)).toHaveLength(13);
    expect(Object.keys(loaded.ports.athens!.market)).toHaveLength(24);
    expect(loaded.ports.athens!.market.wine!.stock)
      .toBe(v0Save.state.ports.athens.market.wine.stock);
    expect(loaded.ports.birgu!.market.coral!.stock)
      .toBe(data.ports.find((port) => port.id === 'birgu')!.market.coral!.target);
    expect(v0Save.schemaVersion).toBe(0);
    expect(v0Save.state).not.toHaveProperty('goals');
  });

  it('adds stage markets to a version 6 save without consuming its random stream', () => {
    const file = structuredClone(serialize(createWorld(data, { seed: 31, playerName: 'Captain' }))) as
      { schemaVersion: number; state: { schemaVersion: number; rng: unknown; ports: Record<string, { market: Record<string, unknown> }> } };
    file.schemaVersion = 6;
    file.state.schemaVersion = 6;
    delete (file.state as { agents?: unknown }).agents;
    delete (file.state as { traffic?: unknown }).traffic;
    delete (file.state.rng as { agents?: unknown }).agents;
    for (const id of Object.keys(file.state.ports)) {
      if (!['athens', 'istanbul', 'alexandria', 'beirut', 'venice'].includes(id)) {
        delete file.state.ports[id];
        continue;
      }
      for (const goodId of Object.keys(file.state.ports[id]!.market)) {
        if (!['grain', 'wine', 'honey', 'cotton', 'cedar', 'soap', 'copper', 'glass', 'carpets', 'pepper'].includes(goodId)) {
          delete file.state.ports[id]!.market[goodId];
        }
      }
    }
    const oldRng = structuredClone(file.state.rng);
    const oldWine = structuredClone(file.state.ports.athens!.market.wine);
    const loaded = deserialize(file, data);
    expect(loaded.rng).toMatchObject(oldRng as object);
    expect(loaded.ports.athens!.market.wine).toEqual(oldWine);
    expect(loaded.ports.birgu!.market.coral!.stock).toBe(loaded.ports.birgu!.market.coral!.target);
    expect(file.state.ports.birgu).toBeUndefined();
  });

  it('migrates version 4 actors into the skill state without mutating the source', () => {
    const original = createWorld(data, { seed: 31, playerName: 'Captain' });
    const file = serialize(original);
    const old = structuredClone(file) as unknown as {
      schemaVersion: number;
      state: { schemaVersion: number; captains: Record<string, Record<string, unknown>> };
    };
    old.schemaVersion = 4;
    old.state.schemaVersion = 4;
    delete (old.state as { agents?: unknown }).agents;
    delete (old.state as { traffic?: unknown }).traffic;
    delete ((old.state as { rng: { agents?: unknown } }).rng).agents;
    for (const captain of Object.values(old.state.captains)) {
      delete captain.sailedKm;
      delete captain.turnoverRemainder;
      delete captain.tradeFameVoyageIndex;
      delete captain.tradeFameAwarded;
      delete captain.donationWeek;
      delete captain.donationPoints;
      for (const progress of Object.values(captain.skills as Record<string, Record<string, unknown>>))
        delete progress.maxLevel;
    }
    const loaded = deserialize(old, data);
    expect(loaded.schemaVersion).toBe(11);
    expect(loaded.captains[loaded.playerCaptainId]!.skills.navigation)
      .toEqual({ level: 1, xp: 0, master: false, maxLevel: 1 });
    expect(old.state.captains.cap_1).not.toHaveProperty('sailedKm');
  });

  it('migrates version 5 reputation defaults and preserves the original save', () => {
    const file = structuredClone(serialize(createWorld(data, { seed: 31, playerName: 'Captain' }))) as
      { schemaVersion: number; state: { schemaVersion: number; captains: Record<string, Record<string, unknown>> } };
    file.schemaVersion = 5;
    file.state.schemaVersion = 5;
    delete (file.state as { agents?: unknown }).agents;
    delete (file.state as { traffic?: unknown }).traffic;
    delete ((file.state as { rng: { agents?: unknown } }).rng).agents;
    for (const captain of Object.values(file.state.captains)) {
      captain.titleLevel = 0;
      delete captain.turnoverRemainder;
      delete captain.tradeFameVoyageIndex;
      delete captain.tradeFameAwarded;
      delete captain.donationWeek;
      delete captain.donationPoints;
    }
    const loaded = deserialize(file, data);
    expect(loaded.schemaVersion).toBe(11);
    expect(loaded.captains[loaded.playerCaptainId]).toMatchObject({
      titleLevel: 1, turnoverRemainder: {}, donationWeek: -1, donationPoints: 0,
    });
    expect(file.state.captains.cap_1).not.toHaveProperty('donationWeek');
  });

  it('rejects garbage, foreign files, mismatched versions, and bad state with useful errors', () => {
    expect(() => deserialize(null, data)).toThrow(SaveError);
    expect(() => deserialize({ hello: 'world' }, data)).toThrow(
      /Invalid save header/,
    );
    const file = serialize(
      createWorld(data, { seed: 31, playerName: 'Captain' }),
    );
    expect(() => deserialize({ ...file, format: 'other' }, data)).toThrow(
      /format/,
    );
    expect(() => deserialize({ ...file, schemaVersion: 12 }, data)).toThrow(
      /Unsupported save version 12/,
    );
    expect(() => deserialize({ ...file, seed: 42 }, data)).toThrow(
      /seed does not match/,
    );
    expect(() => deserialize({ ...file, savedAt: 'yesterday' }, data)).toThrow(
      /savedAt/,
    );
    const badState = structuredClone(file.state) as typeof file.state & {
      player: { ship: { crew: number } };
    };
    badState.player.ship.crew = -1;
    expect(() => deserialize({ ...file, state: badState }, data)).toThrow(
      /player.ship.crew/,
    );
    const missingPort = structuredClone(file.state) as {
      ports: Record<string, unknown>;
    };
    delete missingPort.ports.athens;
    expect(() => deserialize({ ...file, state: missingPort }, data)).toThrow(
      /ports do not match/,
    );
  });
});
