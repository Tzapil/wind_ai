import 'fake-indexeddb/auto';
import { deleteDB } from 'idb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
  createWorld,
  deserialize,
  serialize,
} from '@poputnogo-vetra/core';
import type { GameData, WorldState } from '@poputnogo-vetra/core';
import goods from '../public/data/goods.json';
import ports from '../public/data/ports.json';
import ship from '../public/data/ship.json';
import wind from '../public/data/wind.json';
import balance from '../public/data/balance.json';
import { BrowserSaves } from '../src/store/BrowserSaves';
import { ClientStore } from '../src/store/ClientStore';
import type { WorkerRequest, WorkerResponse } from '../src/worker/protocol';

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

function fakeWorker() {
  let world = createWorld(data, { seed: 42, playerName: 'Капитан' });
  const messages: WorkerRequest[] = [];
  const worker = {
    onmessage: null as ((event: MessageEvent<WorkerResponse>) => void) | null,
    terminate() {},
    emit(message: WorkerResponse) {
      this.onmessage?.({ data: message } as MessageEvent<WorkerResponse>);
    },
    postMessage(message: WorkerRequest) {
      messages.push(message);
      if (message.type === 'requestSave') {
        this.emit({ type: 'saveData', save: serialize(world) });
      } else if (message.type === 'load') {
        try {
          world = deserialize(message.save, data);
          this.emit({
            type: 'snapshot',
            tick: world.tick,
            state: world,
            events: [],
            at: 0,
          });
        } catch (error) {
          this.emit({ type: 'error', message: String(error) });
        }
      }
    },
  };
  return {
    worker,
    messages,
    setWorld(value: WorldState) {
      world = value;
      worker.emit({
        type: 'snapshot',
        tick: world.tick,
        state: world,
        events: [],
        at: 0,
      });
    },
  };
}

const opened: BrowserSaves[] = [];
afterEach(async () => {
  for (const saves of opened.splice(0)) await saves.dispose();
  await deleteDB('poputnogo-vetra-saves');
});

describe('browser saves', () => {
  it('round trips a manual slot through fake IndexedDB with metadata', async () => {
    const fake = fakeWorker();
    const client = new ClientStore(fake.worker as unknown as Worker);
    fake.worker.emit({ type: 'ready' });
    const saves = new BrowserSaves(client);
    opened.push(saves);
    await saves.saveSlot('slot1');
    expect(saves.slots.value).toMatchObject([
      {
        slot: 'slot1',
        silver: data.balance.startSilver,
        playerName: 'Капитан',
        gameDate: { year: 1550, month: 5, dayOfMonth: 1, hour: 8 },
      },
    ]);
    expect(saves.slots.value[0]?.savedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    const changed = createWorld(data, { seed: 7, playerName: 'Другой' });
    fake.setWorld(changed);
    await saves.loadSlot('slot1');
    expect(client.snapshot.value?.state.seed).toBe(42);
    expect(client.snapshot.value?.state.player.name).toBe('Капитан');
    client.dispose();
  });

  it('autosaves on port entry and on a new day at sea', async () => {
    const fake = fakeWorker();
    const client = new ClientStore(fake.worker as unknown as Worker);
    fake.worker.emit({ type: 'ready' });
    const saves = new BrowserSaves(client);
    opened.push(saves);
    const world = createWorld(data, { seed: 42, playerName: 'Капитан' });
    fake.setWorld(world);
    expect(
      fake.messages.filter((message) => message.type === 'requestSave'),
    ).toHaveLength(0);
    world.player.location = { kind: 'sea' };
    world.tick = 599;
    fake.setWorld(structuredClone(world));
    world.tick = 600;
    fake.setWorld(structuredClone(world));
    await vi.waitFor(() => expect(saves.slots.value[0]?.slot).toBe('auto'));
    expect(
      fake.messages.filter((message) => message.type === 'requestSave'),
    ).toHaveLength(1);
    world.player.location = { kind: 'port', portId: 'athens' };
    fake.setWorld(structuredClone(world));
    await vi.waitFor(() =>
      expect(
        fake.messages.filter((message) => message.type === 'requestSave'),
      ).toHaveLength(2),
    );
    expect(saves.slots.value[0]?.slot).toBe('auto');
    client.dispose();
  });

  it('reports a damaged imported file without crashing the client', async () => {
    const fake = fakeWorker();
    const client = new ClientStore(fake.worker as unknown as Worker);
    fake.worker.emit({ type: 'ready' });
    const saves = new BrowserSaves(client);
    opened.push(saves);
    const file = new File(['{"format":"bad"}'], 'broken.json', {
      type: 'application/json',
    });
    await expect(saves.importFile(file, 'slot2')).rejects.toThrow(/повреждён/);
    expect(saves.error.value).toMatch(/повреждён/);
    expect(saves.slots.value).toEqual([]);
    client.dispose();
  });
});
