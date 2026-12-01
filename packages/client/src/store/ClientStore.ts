import { signal } from '@preact/signals';
import type { Command, GameEvent, SaveFile } from '@poputnogo-vetra/core';
import type {
  DataUrls,
  DebugInfo,
  ReplayPackage,
  WorkerRequest,
  WorkerResponse,
} from '../worker/protocol';

const EVENT_LIMIT = 500;

const dataUrls: DataUrls = {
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
};

type Snapshot = Extract<WorkerResponse, { type: 'snapshot' }>;
type StartRequest = Extract<WorkerRequest, { type: 'newGame' | 'load' }>;
type TimeScale = 1 | 2 | 4 | 16 | 64;

/** Holds the latest worker snapshots and the recent game event journal. */
export class ClientStore {
  readonly snapshot = signal<Snapshot | null>(null);
  readonly prevSnapshot = signal<Snapshot | null>(null);
  readonly events = signal<readonly GameEvent[]>([]);
  readonly timeScale = signal<TimeScale>(1);
  readonly paused = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly menuActive = signal(true);
  readonly debugInfo = signal<DebugInfo | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  private ready = false;
  private pendingStart: StartRequest | null = null;
  private readonly worker: Worker;
  private readonly saveQueue: {
    resolve: (save: SaveFile) => void;
    reject: (error: Error) => void;
  }[] = [];
  private pendingLoad: {
    resolve: () => void;
    reject: (error: Error) => void;
  } | null = null;
  private readonly replayQueue: {
    resolve: (bundle: ReplayPackage) => void;
    reject: (error: Error) => void;
  }[] = [];

  constructor(worker?: Worker) {
    this.worker =
      worker ??
      new Worker(new URL('../worker/worker.ts', import.meta.url), {
        type: 'module',
      });
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      this.receive(event.data);
    };
    this.post({ type: 'init', dataUrls });
  }

  /** Starts a world after the worker has loaded its static data. */
  newGame(seed: number, playerName: string, shipName?: string): void {
    this.start({ type: 'newGame', seed, playerName, ...(shipName ? { shipName } : {}) });
  }

  /** Loads a saved world after the worker has loaded its static data. */
  load(save: unknown): void {
    this.start({ type: 'load', save });
  }

  /** Resolves after a loaded world produces its first snapshot. */
  loadSave(save: unknown): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pendingLoad?.reject(new Error('Load replaced'));
      this.pendingLoad = { resolve, reject };
      this.load(save);
    });
  }

  /** Requests an authoritative save from the worker. Requests are serialized. */
  requestSave(): Promise<SaveFile> {
    return new Promise((resolve, reject) => {
      this.saveQueue.push({ resolve, reject });
      if (this.saveQueue.length === 1) this.post({ type: 'requestSave' });
    });
  }

  /** Requests a replayable snapshot and command journal from the worker. */
  requestReplayPackage(): Promise<ReplayPackage> {
    return new Promise((resolve, reject) => {
      this.replayQueue.push({ resolve, reject });
      if (this.replayQueue.length === 1) this.post({ type: 'requestReplayPackage' });
    });
  }

  /** Enables diagnostics and selects map overlays without changing the world. */
  setDebugView(view: { navgrid?: boolean; paths?: boolean } = {}): void {
    this.post({ type: 'debugView', ...view });
  }

  /** Sends a simulation command to the worker. */
  dispatch(command: Command): void {
    this.post({ type: 'cmd', command });
  }

  /** Shows a short message from the active scene. */
  showNotice(message: string): void {
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.notice.value = message;
    this.noticeTimer = setTimeout(() => {
      this.notice.value = null;
      this.noticeTimer = null;
    }, 2500);
  }

  /** Updates the local pause signal and the worker clock. */
  setPaused(paused: boolean): void {
    this.paused.value = paused;
    this.post({ type: 'control', paused });
  }

  /** Requests a speed supported by the current location. */
  setTimeScale(timeScale: TimeScale): void {
    const atSea = this.snapshot.value?.state.player.location.kind === 'sea';
    const effectiveScale = timeScale > 4
      ? import.meta.env.DEV ? timeScale : 1
      : atSea ? timeScale : 1;
    this.timeScale.value = effectiveScale;
    this.post({ type: 'control', timeScale: effectiveScale });
  }

  /** Releases the worker when its owning client is torn down. */
  dispose(): void {
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    const error = new Error('Client store disposed');
    this.pendingLoad?.reject(error);
    this.pendingLoad = null;
    for (const request of this.saveQueue.splice(0)) request.reject(error);
    for (const request of this.replayQueue.splice(0)) request.reject(error);
    this.worker.onmessage = null;
    this.worker.terminate();
  }

  private start(request: StartRequest): void {
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.noticeTimer = null;
    this.notice.value = null;
    this.snapshot.value = null;
    this.prevSnapshot.value = null;
    this.events.value = [];
    this.timeScale.value = 1;
    this.paused.value = false;
    this.error.value = null;
    this.debugInfo.value = null;
    if (this.ready) this.post(request);
    else this.pendingStart = request;
  }

  private receive(message: WorkerResponse): void {
    switch (message.type) {
      case 'ready':
        this.ready = true;
        if (this.pendingStart) {
          this.post(this.pendingStart);
          this.pendingStart = null;
        }
        break;
      case 'snapshot':
        this.prevSnapshot.value = this.snapshot.value;
        this.snapshot.value = message;
        if (message.events.length > 0)
          this.events.value = [...this.events.value, ...message.events].slice(
            -EVENT_LIMIT,
          );
        if (message.state.player.location.kind === 'port')
          this.timeScale.value = 1;
        this.pendingLoad?.resolve();
        this.pendingLoad = null;
        break;
      case 'saveData':
        this.saveQueue.shift()?.resolve(message.save);
        if (this.saveQueue.length > 0) this.post({ type: 'requestSave' });
        break;
      case 'debugInfo':
        this.debugInfo.value = {
          ...message.info,
          ...(message.info.grid ?? this.debugInfo.value?.grid
            ? { grid: message.info.grid ?? this.debugInfo.value!.grid }
            : {}),
        };
        break;
      case 'replayPackage':
        this.replayQueue.shift()?.resolve(message.bundle);
        if (this.replayQueue.length > 0) this.post({ type: 'requestReplayPackage' });
        break;
      case 'error':
        this.error.value = message.message;
        this.pendingLoad?.reject(new Error(message.message));
        this.pendingLoad = null;
        this.saveQueue.shift()?.reject(new Error(message.message));
        if (this.saveQueue.length > 0) this.post({ type: 'requestSave' });
        this.replayQueue.shift()?.reject(new Error(message.message));
        if (this.replayQueue.length > 0) this.post({ type: 'requestReplayPackage' });
        break;
    }
  }

  private post(message: WorkerRequest): void {
    this.worker.postMessage(message);
  }
}
