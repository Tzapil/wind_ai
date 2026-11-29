import assert from 'node:assert/strict';
import process from 'node:process';
import { loadData, runSeed } from './index.mjs';

const data = await loadData();
for (const seed of [2, 41]) {
  const result = runSeed(data, seed, 100);
  assert.equal(result.completed, true, `seed ${seed} did not complete 100 days`);
  assert.equal(result.stalled, false, `seed ${seed}: ${result.stallReason}`);
  assert.equal(result.groundings, 0, `seed ${seed} ran aground`);
  process.stdout.write(`Seed ${seed}: 100 days, no stall or grounding\n`);
}
