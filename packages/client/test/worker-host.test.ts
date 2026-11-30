import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
  parseNavGrid,
  deserialize,
  hashState,
  step,
} from '@poputnogo-vetra/core';
import type { GameData, GameEvent } from '@poputnogo-vetra/core';
import { z } from 'zod';
import { loadGameData } from '../src/worker/data';
import { SimulationHost } from '../src/worker/host';
import type { DataUrls, WorkerResponse } from '../src/worker/protocol';

const base = join(process.cwd(), 'packages/client/public/data');
const json = (name: string): unknown =>
  JSON.parse(readFileSync(join(base, name), 'utf8'));
const data: GameData = {
  goods: z.array(GoodDefSchema).parse(json('goods.json')),
  ports: z.array(PortDefSchema).parse(json('ports.json')),
  ships: [ShipDefSchema.parse(json('ship.json'))],
  wind: WindDefSchema.parse(json('wind.json')),
  balance: BalanceSchema.parse(json('balance.json')),
  nav: parseNavGrid(readFileSync(join(base, 'navgrid.bin'))),
};
const urls: DataUrls = {
  goods: '/data/goods.json',
  ports: '/data/ports.json',
  ship: '/data/ship.json',
  wind: '/data/wind.json',
  balance: '/data/balance.json',
  skills: '/data/skills.json',
  abilities: '/data/abilities.json',
  xpRules: '/data/xp-rules.json',
  navgrid: '/data/navgrid.bin',
};

async function started(runStep?: typeof step) {
  const messages: WorkerResponse[] = [];
  const host = new SimulationHost(
    (message) => messages.push(message),
    async () => data,
    runStep,
  );
  await host.handle({ type: 'init', dataUrls: urls }, 0);
  await host.handle({ type: 'newGame', seed: 123, playerName: 'Captain' }, 0);
  return { host, messages };
}

describe('worker host', () => {
  it('exports a replay bundle that reconstructs the final hash', async () => {
    const { host, messages } = await started();
    await host.handle({ type: 'cmd', command: { type: 'DevAddSilver', amount: 120 } }, 0);
    await host.handle({ type: 'cmd', command: { type: 'DevSetWind', regionId: 'aegean', fromDeg: 45 } }, 0);
    host.frame(100);
    await host.handle({ type: 'requestReplayPackage' }, 100);
    const response = messages.at(-1);
    expect(response?.type).toBe('replayPackage');
    if (response?.type !== 'replayPackage') return;
    const bundle = response.bundle;
    expect(bundle.commandLog).toHaveLength(2);
    const replay = deserialize(bundle.initialSave, data);
    const final = deserialize(bundle.save, data);
    while (replay.tick < final.tick) {
      step(replay, bundle.commandLog.filter((entry) => entry.tick === replay.tick).map((entry) => entry.command), data);
    }
    expect(hashState(replay)).toBe(bundle.finalHash);
    expect(hashState(final)).toBe(bundle.finalHash);
  });

  it('rejects developer commands and x64 in release mode', async () => {
    const messages: WorkerResponse[] = [];
    const host = new SimulationHost((message) => messages.push(message), async () => data, step, false);
    await host.handle({ type: 'init', dataUrls: urls }, 0);
    await host.handle({ type: 'newGame', seed: 123, playerName: 'Captain' }, 0);
    await host.handle({ type: 'cmd', command: { type: 'DevAddSilver', amount: 100 } }, 0);
    expect(messages.at(-1)).toMatchObject({ type: 'snapshot', events: [{ type: 'CommandRejected', reason: 'dev_disabled' }] });
    expect(host.commandLog).toEqual([]);
    await host.handle({ type: 'control', timeScale: 64 }, 0);
    host.frame(100);
    expect(messages.at(-1)).toMatchObject({ type: 'snapshot', tick: 201 });
  });

  it('runs x16 at sea and reports debug metrics', async () => {
    const { host, messages } = await started();
    await host.handle({ type: 'cmd', command: { type: 'LeavePort' } }, 0);
    host.frame(100);
    await host.handle({ type: 'control', timeScale: 16 }, 100);
    await host.handle({ type: 'debugView', navgrid: true, paths: true }, 100);
    await host.handle({ type: 'cmd', command: { type: 'SetCourseToPort', portId: 'istanbul' } }, 100);
    host.frame(200);
    expect(messages.at(-1)).toMatchObject({ type: 'snapshot', tick: 217 });
    const debug = messages.find((message) => message.type === 'debugInfo');
    expect(debug).toMatchObject({ type: 'debugInfo', info: { navgrid: true, paths: true, grid: { cellKm: 1 } } });
    await host.handle({ type: 'debugView' }, 200);
    const metric = messages.at(-1);
    expect(metric?.type).toBe('debugInfo');
    if (metric?.type === 'debugInfo') expect(metric.info.pathMs).toBeGreaterThan(0);
  });

  it('runs 600 ticks in sixty seconds at normal speed', async () => {
    const { host, messages } = await started();
    for (let now = 100; now <= 60_000; now += 100) host.frame(now);
    expect(messages[0]).toEqual({ type: 'ready' });
    expect(messages.at(-1)).toMatchObject({ type: 'snapshot', tick: 800 });
  });

  it('pauses and resumes without catching up elapsed time', async () => {
    const { host, messages } = await started();
    host.frame(100);
    await host.handle({ type: 'control', paused: true }, 100);
    host.frame(60_100);
    expect(messages.at(-1)).toMatchObject({ tick: 201 });
    await host.handle({ type: 'control', paused: false }, 60_100);
    host.frame(60_200);
    host.frame(60_300);
    expect(messages.at(-1)).toMatchObject({ tick: 202 });
  });

  it('uses x4 only at sea and limits a delayed frame to forty ticks', async () => {
    const { host, messages } = await started();
    await host.handle({ type: 'control', timeScale: 4 }, 0);
    host.frame(100);
    expect(messages.at(-1)).toMatchObject({ tick: 201 });
    await host.handle({ type: 'cmd', command: { type: 'LeavePort' } }, 100);
    host.frame(200);
    expect(messages.at(-1)).toMatchObject({ tick: 202 });
    expect(host.commandLog).toEqual([
      { tick: 201, command: { type: 'LeavePort' } },
    ]);
    await host.handle({ type: 'control', timeScale: 4 }, 200);
    host.frame(300);
    expect(messages.at(-1)).toMatchObject({ tick: 206 });
    host.frame(60_300);
    expect(messages.at(-1)).toMatchObject({ tick: 246 });
    host.frame(60_400);
    expect(messages.at(-1)).toMatchObject({ tick: 250 });
  });

  it('resets x4 on entering port', async () => {
    let enter = false;
    const runStep: typeof step = (state, commands): GameEvent[] => {
      state.tick += 1;
      if (commands.some((command) => command.type === 'LeavePort'))
        state.player.location = { kind: 'sea' };
      else if (enter) {
        state.player.location = { kind: 'port', portId: 'athens' };
        enter = false;
        return [{ type: 'PortEntered', portId: 'athens' }];
      }
      return [];
    };
    const { host, messages } = await started(runStep);
    await host.handle({ type: 'cmd', command: { type: 'LeavePort' } }, 0);
    host.frame(100);
    await host.handle({ type: 'control', timeScale: 4 }, 100);
    enter = true;
    host.frame(200);
    host.frame(300);
    expect(messages.at(-1)).toMatchObject({ tick: 206 });
  });

  it('reports a step failure and never advances again', async () => {
    const runStep = (): GameEvent[] => {
      throw new Error('step failed');
    };
    const { host, messages } = await started(runStep);
    host.frame(100);
    expect(messages.at(-1)).toEqual({ type: 'error', message: 'step failed' });
    host.frame(200);
    expect(messages.at(-1)).toEqual({ type: 'error', message: 'step failed' });
  });

  it('fetches and validates generated JSON and the binary grid', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      const name = url.split('/').at(-1)!;
      const contents = readFileSync(join(base, name));
      return new Response(contents, { status: 200 });
    });
    try {
      const loaded = await loadGameData(urls);
      expect(loaded.ports).toHaveLength(13);
      expect(loaded.nav.width).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
