import { describe, expect, it } from 'vitest';
import balance from '../../data/balance.json';
import shipDef from '../../packages/client/public/data/ship.json';
import { overloadMultiplier } from '../../packages/core/src/movement.ts';
import { planLoad } from './planning.mjs';

describe('balance bot load planning', () => {
  const ship = { crew: 4, provisions: 1, cargo: [] };

  it('reserves food for the speed of the loaded ship', () => {
    const plan = planLoad(ship, shipDef, balance, 5.71, 55, overloadMultiplier);
    expect(plan).not.toBeNull();
    expect(plan.days).toBeGreaterThan(9);
    expect(plan.provisions).toBe(4);
    expect(55 + ship.provisions + plan.provisions).toBeLessThanOrEqual(shipDef.hold);
    expect((ship.provisions + plan.provisions) * 10 / ship.crew)
      .toBeGreaterThanOrEqual(plan.days * (1 + balance.voyageProvisionReserve));
  });

  it('rejects cargo that leaves too little space for food', () => {
    expect(planLoad(ship, shipDef, balance, 5.71, 57, overloadMultiplier))
      .toBeNull();
  });
});
