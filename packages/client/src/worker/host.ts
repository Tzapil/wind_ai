import {
  createWorld,
  deserialize,
  serialize,
  step,
} from '@poputnogo-vetra/core';
import type {
  Command,
  GameData,
  GameEvent,
  WorldState,
} from '@poputnogo-vetra/core';
import { loadGameData } from './data';
import { workerRequestSchema } from './protocol';
import type { DataUrls, WorkerResponse } from './protocol';

const TICKS_PER_SECOND = 10;
const MAX_TICKS_PER_FRAME = 40;

type TimeScale = 1 | 2 | 4;
type Step = typeof step;

/** Owns simulation timing and message handling; frame time is supplied by the caller. */
export class SimulationHost {
  private data: GameData | null = null;
  private state: WorldState | null = null;
  private readonly commands: Command[] = [];
  private readonly log: { tick: number; command: Command }[] = [];
  private accumulator = 0;
  private lastNow: number | null = null;
  private paused = false;
  private timeScale: TimeScale = 1;
  private halted = false;
  private debugView = { navgrid: false, paths: false };

  constructor(
    private readonly post: (response: WorkerResponse) => void,
    private readonly fetchData: (
      urls: DataUrls,
    ) => Promise<GameData> = loadGameData,
    private readonly runStep: Step = step,
  ) {}

  /** A detached command journal for replay and diagnostics. */
  get commandLog(): readonly { tick: number; command: Command }[] {
    return this.log.map(({ tick, command }) => ({
      tick,
      command: structuredClone(command),
    }));
  }

  /** Handles one validated request from the main thread. */
  async handle(input: unknown, now: number): Promise<void> {
    try {
      const message = workerRequestSchema.parse(input);
      switch (message.type) {
        case 'init':
          this.data = null;
          this.state = null;
          this.commands.length = 0;
          this.log.length = 0;
          this.resetClock();
          this.data = await this.fetchData(message.dataUrls);
          this.post({ type: 'ready' });
          break;
        case 'newGame':
          if (!this.data) throw new Error('Worker is not initialized');
          this.state = createWorld(this.data, message);
          this.restart(now);
          break;
        case 'load':
          if (!this.data) throw new Error('Worker is not initialized');
          this.state = deserialize(message.save, this.data);
          this.restart(now);
          break;
        case 'cmd':
          if (!this.state || this.halted) throw new Error('No active world');
          this.commands.push(message.command);
          break;
        case 'control':
          if (message.paused !== undefined) {
            this.paused = message.paused;
            this.lastNow = null;
          }
          if (message.timeScale !== undefined) {
            this.timeScale =
              this.state?.player.location.kind === 'sea'
                ? message.timeScale
                : 1;
            this.lastNow = now;
          }
          break;
        case 'requestSave':
          if (!this.state) throw new Error('No active world');
          this.post({ type: 'saveData', save: serialize(this.state) });
          break;
        case 'debugView':
          this.debugView = {
            navgrid: message.navgrid ?? this.debugView.navgrid,
            paths: message.paths ?? this.debugView.paths,
          };
          break;
      }
    } catch (error) {
      this.report(error);
    }
  }

  /** Advances at most forty simulation ticks and emits one complete snapshot. */
  frame(now: number): void {
    if (this.lastNow === null) {
      this.lastNow = now;
      return;
    }
    const elapsed = Math.max(0, now - this.lastNow);
    this.lastNow = now;
    if (!this.state || !this.data || this.paused || this.halted) return;
    this.accumulator = Math.min(
      this.accumulator + (elapsed * TICKS_PER_SECOND * this.timeScale) / 1000,
      MAX_TICKS_PER_FRAME,
    );
    const ticks = Math.floor(this.accumulator);
    if (ticks === 0) return;
    const events: GameEvent[] = [];
    for (let index = 0; index < ticks; index += 1) {
      const commands = this.commands.splice(0);
      for (const command of commands)
        this.log.push({
          tick: this.state.tick,
          command: structuredClone(command),
        });
      try {
        events.push(...this.runStep(this.state, commands, this.data));
      } catch (error) {
        this.halted = true;
        this.report(error);
        return;
      }
      if (this.state.player.location.kind === 'port') this.timeScale = 1;
    }
    this.accumulator -= ticks;
    this.post({
      type: 'snapshot',
      tick: this.state.tick,
      state: structuredClone(this.state),
      events,
      at: now,
    });
  }

  private restart(now: number): void {
    this.commands.length = 0;
    this.log.length = 0;
    this.resetClock();
    this.lastNow = now;
    this.post({
      type: 'snapshot',
      tick: this.state!.tick,
      state: structuredClone(this.state!),
      events: [],
      at: now,
    });
  }

  private resetClock(): void {
    this.accumulator = 0;
    this.lastNow = null;
    this.paused = false;
    this.timeScale = 1;
    this.halted = false;
  }

  private report(error: unknown): void {
    this.post({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
