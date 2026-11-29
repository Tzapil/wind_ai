import { effect, signal } from '@preact/signals';
import type { WorldState } from '@poputnogo-vetra/core';
import { openDB, type DBSchema } from 'idb';
import type { ClientStore } from './ClientStore';

export interface TelemetryVoyage {
  index: number;
  fromPortId: string;
  toPortId: string | null;
  profit: number;
  realDurationMs: number | null;
  startedAfterActiveMs: number;
}

export interface TelemetryReport {
  version: 1;
  gameKey: string;
  startedAt: string;
  realTimeMs: number;
  pausedMs: number;
  portMs: number;
  seaMs: number;
  tradesCount: number;
  tradesBaseline: number;
  voyageBaseline: number;
  goalAfterActiveMs: number | null;
  voyages: TelemetryVoyage[];
}

interface TelemetryDatabase extends DBSchema {
  sessions: { key: string; value: { id: string; report: TelemetryReport } };
}

const DATABASE_NAME = 'poputnogo-vetra-telemetry';
const PERSIST_INTERVAL_MS = 5000;

function gameKey(state: WorldState): string {
  return `${state.seed}:${state.player.name}`;
}

function emptyReport(state: WorldState, now: number): TelemetryReport {
  return {
    version: 1,
    gameKey: gameKey(state),
    startedAt: new Date(now).toISOString(),
    realTimeMs: 0,
    pausedMs: 0,
    portMs: 0,
    seaMs: 0,
    tradesCount: 0,
    tradesBaseline: state.stats.tradesCount,
    voyageBaseline: state.stats.voyages.length -
      (state.stats.voyages.at(-1)?.endTick === null ? 1 : 0),
    goalAfterActiveMs: null,
    voyages: [],
  };
}

/** Keeps local, real-time playtest measurements outside the simulation save. */
export class PlaytestTelemetry {
  readonly report = signal<TelemetryReport | null>(null);
  readonly error = signal(false);

  private readonly database = openDB<TelemetryDatabase>(DATABASE_NAME, 1, {
    upgrade(database) {
      database.createObjectStore('sessions', { keyPath: 'id' });
    },
  });
  private readonly stopWatching: () => void;
  private readonly timer: ReturnType<typeof setInterval>;
  private lastAt: number | null = null;
  private lastPersistAt = 0;
  private resetNext = false;
  private writeQueue: Promise<void> = Promise.resolve();
  private currentState: WorldState | null = null;
  private currentPaused = false;
  private active = false;

  constructor(
    private readonly client: ClientStore,
    private readonly now: () => number = () => Date.now(),
  ) {
    const ready = this.database.then(async (database) =>
      (await database.get('sessions', 'active'))?.report ?? null,
    );
    let stored: TelemetryReport | null = null;
    let loaded = false;
    void ready.then((report) => {
      stored = report;
      loaded = true;
      if (!this.resetNext) this.report.value = report;
      this.observe(stored);
    }).catch(() => { this.error.value = true; });
    this.stopWatching = effect(() => {
      if (loaded) this.observe(stored);
      this.currentState = client.snapshot.value?.state ?? null;
      this.currentPaused = client.paused.value;
      if (loaded) this.observe(stored);
    });
    this.timer = setInterval(() => {
      if (!loaded) return;
      this.observe(stored);
      if (this.now() - this.lastPersistAt >= PERSIST_INTERVAL_MS) void this.persist();
    }, 1000);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  /** Begins fresh measurements on the next new-game snapshot. */
  startNewGame(): void {
    this.observe();
    this.resetNext = true;
    this.report.value = null;
    this.lastAt = null;
  }

  /** Counts time only while the player is in a game session. */
  setActive(active: boolean): void {
    this.observe();
    this.active = active;
    this.lastAt = active ? this.now() : null;
    if (!active) void this.persist();
  }

  /** Captures elapsed time and returns a snapshot suitable for display or export. */
  snapshot(): TelemetryReport | null {
    this.observe();
    return this.report.value ? structuredClone(this.report.value) : null;
  }

  /** Downloads the current local report as JSON. */
  download(): void {
    const report = this.snapshot();
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `poputnogo-vetra-telemetry-${report.startedAt.slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  /** Flushes the last measurements and releases the browser database. */
  async dispose(): Promise<void> {
    this.stopWatching();
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.observe();
    await this.persist();
    (await this.database).close();
  }

  private readonly onVisibilityChange = () => {
    this.observe();
    if (document.visibilityState === 'hidden') void this.persist();
  };

  private observe(stored: TelemetryReport | null = null): void {
    const state = this.currentState;
    if (!state || !this.active) return;
    const now = this.now();
    let report = this.report.peek();
    if (this.resetNext || !report || report.gameKey !== gameKey(state)) {
      report = !this.resetNext && stored?.gameKey === gameKey(state)
        ? structuredClone(stored)
        : emptyReport(state, now);
      this.resetNext = false;
      this.lastAt = now;
    }
    const elapsed = Math.max(0, now - (this.lastAt ?? now));
    report.realTimeMs += elapsed;
    if (this.currentPaused) report.pausedMs += elapsed;
    else if (state.player.location.kind === 'port') report.portMs += elapsed;
    else report.seaMs += elapsed;
    this.lastAt = now;

    // Core stats are authoritative; snapshots may skip intermediate ticks.
    report.tradesCount = Math.max(0, state.stats.tradesCount - report.tradesBaseline);
    const activeMs = report.realTimeMs - report.pausedMs;
    for (let index = report.voyageBaseline; index < state.stats.voyages.length; index += 1) {
      const voyage = state.stats.voyages[index]!;
      let item = report.voyages.find((entry) => entry.index === index);
      if (!item) {
        item = {
          index,
          fromPortId: voyage.fromPortId,
          toPortId: null,
          profit: 0,
          realDurationMs: null,
          startedAfterActiveMs: activeMs,
        };
        report.voyages.push(item);
      }
      item.toPortId = voyage.toPortId;
      item.profit = voyage.profit;
      if (voyage.endTick !== null && item.realDurationMs === null)
        item.realDurationMs = activeMs - item.startedAfterActiveMs;
    }
    if (state.goals.pinnaceSavingsReached && report.goalAfterActiveMs === null)
      report.goalAfterActiveMs = activeMs;
    this.report.value = { ...report, voyages: [...report.voyages] };
  }

  private persist(): Promise<void> {
    const report = this.snapshot();
    if (!report) return this.writeQueue;
    this.lastPersistAt = this.now();
    this.writeQueue = this.writeQueue.catch(() => undefined).then(async () => {
      await (await this.database).put('sessions', { id: 'active', report });
      this.error.value = false;
    }).catch(() => { this.error.value = true; });
    return this.writeQueue;
  }
}
