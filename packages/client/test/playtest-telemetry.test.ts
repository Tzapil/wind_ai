import 'fake-indexeddb/auto';
import { signal } from '@preact/signals';
import { deleteDB } from 'idb';
import { afterEach, expect, it, vi } from 'vitest';
import type { WorldState } from '@poputnogo-vetra/core';
import { PlaytestTelemetry } from '../src/store/PlaytestTelemetry';
import type { ClientStore } from '../src/store/ClientStore';
import type { WorkerResponse } from '../src/worker/protocol';

type Snapshot = Extract<WorkerResponse, { type: 'snapshot' }>;

function world(): WorldState {
  return {
    seed: 12,
    player: { name: 'Мария', location: { kind: 'port', portId: 'athens' } },
    stats: { tradesCount: 0, voyages: [] },
    goals: { pinnaceSavingsReached: false },
  } as WorldState;
}

function fakeClient() {
  return {
    snapshot: signal<Snapshot | null>(null),
    paused: signal(false),
  };
}

function publish(client: ReturnType<typeof fakeClient>, state: WorldState) {
  client.snapshot.value = {
    type: 'snapshot', tick: 0, state: structuredClone(state), events: [], at: 0,
  };
}

afterEach(async () => {
  await deleteDB('poputnogo-vetra-telemetry');
});

it('measures a 20-minute session, pauses, a voyage, trades, and the goal', async () => {
  let now = Date.UTC(2026, 10, 29);
  const client = fakeClient();
  const telemetry = new PlaytestTelemetry(client as unknown as ClientStore, () => now);
  const state = world();
  telemetry.startNewGame();
  telemetry.setActive(true);
  publish(client, state);
  await vi.waitFor(() => expect(telemetry.report.value).not.toBeNull());

  now += 5 * 60000;
  client.paused.value = true;
  now += 2 * 60000;
  client.paused.value = false;
  state.player.location = { kind: 'sea' };
  state.stats.voyages.push({ fromPortId: 'athens', toPortId: null, startTick: 1, endTick: null, profit: 0 });
  publish(client, state);
  now += 8 * 60000;
  state.player.location = { kind: 'port', portId: 'beirut' };
  state.stats.voyages[0]!.toPortId = 'beirut';
  state.stats.voyages[0]!.endTick = 10;
  state.stats.voyages[0]!.profit = 230;
  state.stats.tradesCount = 2;
  publish(client, state);
  now += 5 * 60000;
  state.goals.pinnaceSavingsReached = true;
  publish(client, state);
  telemetry.setActive(false);
  now += 10 * 60000;

  expect(telemetry.snapshot()).toMatchObject({
    realTimeMs: 20 * 60000,
    pausedMs: 2 * 60000,
    portMs: 10 * 60000,
    seaMs: 8 * 60000,
    tradesCount: 2,
    goalAfterActiveMs: 18 * 60000,
    voyages: [{ profit: 230, realDurationMs: 8 * 60000 }],
  });
  await telemetry.dispose();

  const restored = new PlaytestTelemetry(client as unknown as ClientStore, () => now);
  await vi.waitFor(() => expect(restored.report.value?.realTimeMs).toBe(20 * 60000));
  expect(restored.report.value?.voyages[0]?.profit).toBe(230);
  await restored.dispose();
});
