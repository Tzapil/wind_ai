import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import balance from '../../client/public/data/balance.json';
import goods from '../../client/public/data/goods.json';
import ports from '../../client/public/data/ports.json';
import ship from '../../client/public/data/ship.json';
import wind from '../../client/public/data/wind.json';
import {
  BalanceSchema,
  GoodDefSchema,
  PortDefSchema,
  ShipDefSchema,
  WindDefSchema,
} from '../src/data/schemas.js';
import { parseNavGrid } from '../src/nav/navgrid.js';
import { deserialize, serialize } from '../src/save.js';
import { step } from '../src/step.js';
import type { Command, GameData, GameEvent, WorldState } from '../src/types.js';
import { hashState } from '../src/util/hash.js';
import { createWorld } from '../src/world.js';
import golden from './golden-replays/t32.json';

const data: GameData = {
  goods: goods.map((item) => GoodDefSchema.parse(item)),
  ports: ports.map((item) => PortDefSchema.parse(item)),
  ships: [ShipDefSchema.parse(ship)],
  wind: WindDefSchema.parse(wind),
  balance: BalanceSchema.parse(balance),
  nav: parseNavGrid(
    await readFile(
      new URL('../../client/public/data/navgrid.bin', import.meta.url),
    ),
  ),
};

type JournalEntry = { tick: number; command: Command };
const TICKS = 20_000;
const CHECKPOINT_TICK = 10_200;

function recordScenario(): {
  state: WorldState;
  journal: JournalEntry[];
  events: GameEvent[];
} {
  const state = createWorld(data, { seed: 42, playerName: 'Captain' });
  const journal: JournalEntry[] = [];
  const events: GameEvent[] = [];
  let recovering = false;
  let nextCommands: Command[] = [
    { type: 'BuyGoods', goodId: 'wine', qty: 5 },
    { type: 'BuyProvisions', qty: 10 },
    { type: 'LeavePort' },
    { type: 'SetCourseToPort', portId: 'istanbul' },
    { type: 'SetSails', level: 2 },
  ];
  for (let i = 0; i < TICKS; i += 1) {
    const commands = nextCommands;
    nextCommands = [];
    for (const command of commands) journal.push({ tick: state.tick, command });
    const tickEvents = step(state, commands, data);
    // A manual turn frees the ship after grounding; then resume the port route.
    if (tickEvents.some((event) => event.type === 'RanAground')) {
      recovering = true;
      nextCommands = [{ type: 'Steer', dir: 1 }];
    } else if (recovering && !state.player.ship.aground) {
      recovering = false;
      nextCommands = [
        { type: 'Steer', dir: 0 },
        {
          type: 'SetCourseToPort',
          portId: events.some(
            (event) =>
              event.type === 'PortEntered' && event.portId === 'istanbul',
          )
            ? 'alexandria'
            : 'istanbul',
        },
      ];
    }
    events.push(
      ...tickEvents.filter(
        (event) =>
          event.type === 'PortEntered' ||
          event.type === 'TradeExecuted' ||
          event.type === 'CommandRejected',
      ),
    );
    if (
      tickEvents.some(
        (event) => event.type === 'PortEntered' && event.portId === 'istanbul',
      )
    ) {
      nextCommands = [
        { type: 'SellGoods', goodId: 'wine', qty: 5 },
        { type: 'BuyGoods', goodId: 'copper', qty: 5 },
        { type: 'BuyProvisions', qty: 10 },
        { type: 'LeavePort' },
        { type: 'SetCourseToPort', portId: 'alexandria' },
        { type: 'SetSails', level: 2 },
      ];
    }
  }
  return { state, journal, events };
}

function replay(
  journal: readonly JournalEntry[],
  checkpoint: boolean,
): WorldState {
  let state = createWorld(data, { seed: 42, playerName: 'Captain' });
  let cursor = 0;
  for (let i = 0; i < TICKS; i += 1) {
    const commands: Command[] = [];
    while (journal[cursor]?.tick === state.tick)
      commands.push(journal[cursor++]!.command);
    step(state, commands, data);
    if (checkpoint && state.tick === CHECKPOINT_TICK)
      state = deserialize(JSON.parse(JSON.stringify(serialize(state))), data);
  }
  expect(cursor).toBe(journal.length);
  return state;
}

describe('T-32 deterministic trade voyage', () => {
  it('replays 20,000 ticks from a command journal, including a mid-run save', () => {
    const { state, journal, events } = recordScenario();
    expect(events.filter((event) => event.type === 'CommandRejected')).toEqual(
      [],
    );
    expect(events.filter((event) => event.type === 'PortEntered')).toEqual([
      { type: 'PortEntered', portId: 'istanbul' },
      { type: 'PortEntered', portId: 'alexandria' },
    ]);
    expect(events.filter((event) => event.type === 'TradeExecuted')).toEqual([
      expect.objectContaining({
        portId: 'athens',
        goodId: 'wine',
        side: 'buy',
      }),
      expect.objectContaining({
        portId: 'istanbul',
        goodId: 'wine',
        side: 'sell',
      }),
      expect.objectContaining({
        portId: 'istanbul',
        goodId: 'copper',
        side: 'buy',
      }),
    ]);
    expect(state.stats.voyages.map(({ toPortId }) => toPortId)).toEqual([
      'istanbul',
      'alexandria',
    ]);
    const expected = hashState(state);
    expect(hashState(replay(journal, false))).toBe(expected);
    expect(hashState(replay(journal, true))).toBe(expected);
    expect(expected).toBe(golden.hash);
  }, 120_000);
});
