import { signal } from '@preact/signals';
import type { Command, GameEvent } from '@poputnogo-vetra/core';
import type {
  DataUrls,
  WorkerRequest,
  WorkerResponse,
} from '../worker/protocol';

const EVENT_LIMIT = 500;

const dataUrls: DataUrls = {
  goods: '/data/goods.json',
  ports: '/data/ports.json',
  ship: '/data/ship.json',
  wind: '/data/wind.json',
  balance: '/data/balance.json',
  navgrid: '/data/navgrid.bin',
};

type Snapshot = Extract<WorkerResponse, { type: 'snapshot' }>;
type StartRequest = Extract<WorkerRequest, { type: 'newGame' | 'load' }>;
type TimeScale = 1 | 2 | 4;

/** Holds the latest worker snapshots and the recent game event journal. */
export class ClientStore {
  readonly snapshot = signal<Snapshot | null>(null);
  readonly prevSnapshot = signal<Snapshot | null>(null);
  readonly events = signal<readonly GameEvent[]>([]);
  readonly timeScale = signal<TimeScale>(1);
  readonly paused = signal(false);

  private ready = false;
  private pendingStart: StartRequest | null = null;
  private readonly worker: Worker;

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
  newGame(seed: number, playerName: string): void {
    this.start({ type: 'newGame', seed, playerName });
  }

  /** Loads a saved world after the worker has loaded its static data. */
  load(save: unknown): void {
    this.start({ type: 'load', save });
  }

  /** Sends a simulation command to the worker. */
  dispatch(command: Command): void {
    this.post({ type: 'cmd', command });
  }

  /** Updates the local pause signal and the worker clock. */
  setPaused(paused: boolean): void {
    this.paused.value = paused;
    this.post({ type: 'control', paused });
  }

  /** Requests a speed supported by the current location. */
  setTimeScale(timeScale: TimeScale): void {
    const atSea = this.snapshot.value?.state.player.location.kind === 'sea';
    const effectiveScale = atSea ? timeScale : 1;
    this.timeScale.value = effectiveScale;
    this.post({ type: 'control', timeScale: effectiveScale });
  }

  /** Releases the worker when its owning client is torn down. */
  dispose(): void {
    this.worker.onmessage = null;
    this.worker.terminate();
  }

  private start(request: StartRequest): void {
    this.snapshot.value = null;
    this.prevSnapshot.value = null;
    this.events.value = [];
    this.timeScale.value = 1;
    this.paused.value = false;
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
        break;
      case 'saveData':
      case 'error':
        break;
    }
  }

  private post(message: WorkerRequest): void {
    this.worker.postMessage(message);
  }
}
