import { describe, expect, it, vi } from 'vitest';
import type { WorldState } from '@poputnogo-vetra/core';
import { ClientStore } from '../src/store/ClientStore';
import type { WorkerResponse } from '../src/worker/protocol';

function fakeWorker() {
  const postMessage = vi.fn();
  const terminate = vi.fn();
  const worker = {
    onmessage: null as ((event: MessageEvent<WorkerResponse>) => void) | null,
    postMessage,
    terminate,
    emit(message: WorkerResponse) {
      this.onmessage?.({ data: message } as MessageEvent<WorkerResponse>);
    },
  };
  return worker;
}

function snapshot(tick: number, location: 'port' | 'sea'): WorkerResponse {
  const state = {
    player: {
      location:
        location === 'sea'
          ? { kind: 'sea' }
          : { kind: 'port', portId: 'athens' },
    },
  } as WorldState;
  return { type: 'snapshot', tick, state, events: [], at: tick * 100 };
}

describe('ClientStore', () => {
  it('initializes the worker and starts only after ready', () => {
    const worker = fakeWorker();
    const store = new ClientStore(worker as unknown as Worker);
    expect(worker.postMessage).toHaveBeenCalledWith({
      type: 'init',
      dataUrls: {
        goods: '/data/goods.json',
        ports: '/data/ports.json',
        ship: '/data/ship.json',
        ships: '/data/ships.json',
        wind: '/data/wind.json',
        balance: '/data/balance.json',
        skills: '/data/skills.json',
        abilities: '/data/abilities.json',
        xpRules: '/data/xp-rules.json',
        population: '/data/population.json',
        navgrid: '/data/navgrid.bin',
      },
    });
    store.newGame(123, 'Captain');
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    worker.emit({ type: 'ready' });
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      type: 'newGame',
      seed: 123,
      playerName: 'Captain',
    });
    store.dispose();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('keeps two snapshots, bounds the event journal, and resets on load', () => {
    const worker = fakeWorker();
    const store = new ClientStore(worker as unknown as Worker);
    worker.emit({ type: 'ready' });
    const first = snapshot(1, 'sea');
    const second = snapshot(2, 'sea');
    worker.emit(first);
    expect(store.snapshot.value).toBe(first);
    expect(store.prevSnapshot.value).toBeNull();
    worker.emit({
      ...second,
      events: Array.from({ length: 501 }, (_, index) => ({
        type: 'DayStarted' as const,
        day: index,
      })),
    } as WorkerResponse);
    expect(store.snapshot.value?.tick).toBe(2);
    expect(store.prevSnapshot.value).toBe(first);
    expect(store.events.value).toHaveLength(500);
    expect(store.events.value[0]).toEqual({ type: 'DayStarted', day: 1 });
    store.load({ format: 'example' });
    expect(store.snapshot.value).toBeNull();
    expect(store.prevSnapshot.value).toBeNull();
    expect(store.events.value).toEqual([]);
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      type: 'load',
      save: { format: 'example' },
    });
  });

  it('dispatches typed commands and synchronizes controls with port entry', () => {
    const worker = fakeWorker();
    const store = new ClientStore(worker as unknown as Worker);
    worker.emit(snapshot(1, 'sea'));
    store.dispatch({ type: 'SetSails', level: 2 });
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      type: 'cmd',
      command: { type: 'SetSails', level: 2 },
    });
    store.setPaused(true);
    expect(store.paused.value).toBe(true);
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      type: 'control',
      paused: true,
    });
    store.setTimeScale(4);
    expect(store.timeScale.value).toBe(4);
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      type: 'control',
      timeScale: 4,
    });
    worker.emit(snapshot(2, 'port'));
    expect(store.timeScale.value).toBe(1);
  });
});
