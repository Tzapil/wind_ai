import {
  createWorld,
  deserialize,
  findRoute,
  hashState,
  statValue,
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
import { snapshotForClient } from './snapshot';
import { workerRequestSchema } from './protocol';
import type { DataUrls, DebugInfo, ReplayPackage, WorkerResponse } from './protocol';

const TICKS_PER_SECOND = 10;
const MAX_TICKS_PER_FRAME = 40;

type TimeScale = 1 | 2 | 4 | 16 | 64;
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
  private debugActive = false;
  private gridSent = false;
  private initialSave: ReturnType<typeof serialize> | null = null;
  private stepTotalMs = 0;
  private stepMaxMs = 0;
  private stepCount = 0;
  private pathMs = 0;
  private lastDebugAt = 0;

  constructor(
    private readonly post: (response: WorkerResponse) => void,
    private readonly fetchData: (
      urls: DataUrls,
    ) => Promise<GameData> = loadGameData,
    private readonly runStep: Step = step,
    private readonly devEnabled = import.meta.env.DEV,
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
          this.initialSave = null;
          this.debugActive = false;
          this.gridSent = false;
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
          if (message.command.type.startsWith('Dev') && !this.devEnabled) {
            this.post({
              type: 'snapshot',
              tick: this.state.tick,
              state: snapshotForClient(this.state),
              events: [{ type: 'CommandRejected', command: message.command.type, reason: 'dev_disabled' }],
              at: now,
            });
            break;
          }
          this.commands.push(message.command);
          break;
        case 'control':
          if (message.paused !== undefined) {
            this.paused = message.paused;
            this.lastNow = null;
          }
          if (message.timeScale !== undefined) {
            this.timeScale = message.timeScale > 4
              ? this.devEnabled ? message.timeScale : 1
              : this.state?.player.location.kind === 'sea' ? message.timeScale : 1;
            this.lastNow = now;
          }
          break;
        case 'requestSave':
          if (!this.state) throw new Error('No active world');
          this.post({ type: 'saveData', save: serialize(this.state) });
          break;
        case 'requestReplayPackage': {
          if (!this.state || !this.initialSave) throw new Error('No active world');
          const bundle: ReplayPackage = {
            format: 'poputnogo-vetra-replay',
            seed: this.state.seed,
            initialSave: structuredClone(this.initialSave),
            commandLog: [...this.commandLog],
            save: serialize(this.state),
            finalHash: hashState(this.state),
          };
          this.post({ type: 'replayPackage', bundle });
          break;
        }
        case 'debugView':
          this.debugActive = true;
          if (message.navgrid !== undefined) this.gridSent = false;
          this.debugView = {
            navgrid: message.navgrid ?? this.debugView.navgrid,
            paths: message.paths ?? this.debugView.paths,
          };
          this.postDebugInfo();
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
        if (this.debugActive) this.measurePathfinding(commands);
        const start = performance.now();
        events.push(...this.runStep(this.state, commands, this.data));
        const duration = performance.now() - start;
        this.stepTotalMs += duration;
        this.stepMaxMs = Math.max(this.stepMaxMs, duration);
        this.stepCount += 1;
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
      state: snapshotForClient(this.state),
      events,
      at: now,
    });
    if (this.debugActive && now - this.lastDebugAt >= 500) {
      this.lastDebugAt = now;
      this.postDebugInfo();
    }
  }

  private restart(now: number): void {
    this.commands.length = 0;
    this.log.length = 0;
    this.initialSave = serialize(this.state!);
    this.resetClock();
    this.lastNow = now;
    this.post({
      type: 'snapshot',
      tick: this.state!.tick,
      state: snapshotForClient(this.state!),
      events: [],
      at: now,
    });
    if (this.debugActive) this.postDebugInfo();
  }

  private resetClock(): void {
    this.accumulator = 0;
    this.lastNow = null;
    this.paused = false;
    this.timeScale = 1;
    this.halted = false;
    this.stepTotalMs = 0;
    this.stepMaxMs = 0;
    this.stepCount = 0;
    this.pathMs = 0;
    this.lastDebugAt = 0;
  }

  private postDebugInfo(): void {
    if (!this.state || !this.data) return;
    const grid = this.data.nav;
    const captain = this.state.captains[this.state.playerCaptainId]!;
    const ship = captain.shipId ? this.state.ships[captain.shipId] : undefined;
    const def = this.data.ships.find((item) => item.id === ship?.typeId);
    const info: DebugInfo = {
      hash: hashState(this.state),
      stepAvgMs: this.stepCount ? this.stepTotalMs / this.stepCount : 0,
      stepMaxMs: this.stepMaxMs,
      pathMs: this.pathMs,
      ...(def && { speedStat: { base: def.vmaxKn,
        ...statValue(this.state, this.data, captain.id, 'ship.vmax', def.vmaxKn) } }),
      ...this.debugView,
      ...(this.debugView.navgrid && !this.gridSent && {
        grid: {
          cellKm: grid.cellKm,
          width: grid.width,
          height: grid.height,
          originX: grid.originX,
          originY: grid.originY,
          bits: grid.bits,
        },
      }),
    };
    this.post({ type: 'debugInfo', info });
    if (info.grid) this.gridSent = true;
  }

  private measurePathfinding(commands: readonly Command[]): void {
    if (!this.state || !this.data || this.state.player.location.kind !== 'sea') return;
    for (const command of commands) {
      let destination: { x: number; y: number } | undefined;
      if (command.type === 'SetCourseToPoint') destination = { x: command.x, y: command.y };
      if (command.type === 'SetCourseToPort')
        destination = this.data.ports.find((port) => port.id === command.portId)?.anchorage;
      if (!destination) continue;
      const ship = this.state.player.ship;
      const start = performance.now();
      findRoute(this.data.nav, { x: ship.x, y: ship.y }, destination);
      this.pathMs = performance.now() - start;
    }
  }

  private report(error: unknown): void {
    this.post({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
