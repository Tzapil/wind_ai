import { afterEach, describe, expect, it } from 'vitest';
import balance from '../../client/public/data/balance.json';
import { BalanceSchema } from '../src/data/schemas.js';
import { modifierProviders, setDebugModifier, statValue, type Modifier } from '../src/modifiers.js';
import type { WorldState } from '../src/types.js';

const data = { balance: BalanceSchema.parse(balance) };
const originalProviders = modifierProviders.length;
afterEach(() => { modifierProviders.length = originalProviders; });

function state(): WorldState {
  return { captains: { cap_1: { id: 'cap_1', shipId: 'ship_1', modVersion: 0 } },
    ships: { ship_1: { modVersion: 0 } } } as unknown as WorldState;
}

function source(id: string, op: 'add' | 'mul', value: number): Modifier {
  return { source: { kind: 'skill', id }, stat: 'ship.vmax', op, value };
}

describe('statValue', () => {
  it('applies all additions before multiplication and includes every source', () => {
    const world = state();
    modifierProviders.push(() => [source('sail', 'mul', 0.2), source('master', 'add', 2),
      source('tack', 'mul', 0.5)]);
    const result = statValue(world, data, 'cap_1', 'ship.vmax', 10);
    expect(result.value).toBeCloseTo(21.6);
    expect(result.breakdown.map((item) => item.source.id)).toEqual(['sail', 'master', 'tack']);
  });

  it('applies context and balance limits', () => {
    const world = state();
    modifierProviders.push(() => [{ ...source('combat', 'add', -20), when: { inCombat: true } }]);
    expect(statValue(world, data, 'cap_1', 'ship.vmax', 10).value).toBe(10);
    const result = statValue(world, data, 'cap_1', 'ship.vmax', 10, { inCombat: true });
    expect(result.value).toBe(0);
    expect(result.breakdown).toHaveLength(1);
  });

  it('reuses a value until the captain or ship version changes', () => {
    const world = state();
    let calls = 0;
    let bonus = 1;
    modifierProviders.push(() => { calls += 1; return [source('sail', 'add', bonus)]; });
    expect(statValue(world, data, 'cap_1', 'ship.vmax', 10).value).toBe(11);
    bonus = 2;
    expect(statValue(world, data, 'cap_1', 'ship.vmax', 10).value).toBe(11);
    expect(calls).toBe(1);
    world.ships.ship_1!.modVersion += 1;
    expect(statValue(world, data, 'cap_1', 'ship.vmax', 10).value).toBe(12);
    setDebugModifier(world, 'cap_1', { source: { kind: 'debug', id: 'speed-20' },
      stat: 'ship.vmax', op: 'mul', value: 0.2 });
    expect(statValue(world, data, 'cap_1', 'ship.vmax', 10).value).toBeCloseTo(14.4);
    expect(calls).toBe(3);
  });
});
