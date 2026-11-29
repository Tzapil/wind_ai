import { startGame } from './start-game';
import { expect, test } from '@playwright/test';
import type { BrowserSaves } from '../src/store/BrowserSaves';
import type { ClientStore } from '../src/store/ClientStore';

type DebugWindow = Window & {
  poputnogo: { store: ClientStore; saves: BrowserSaves };
};

test('a worker world survives a browser slot save and load', async ({
  page,
}) => {
  await startGame(page);
  await page.evaluate(() => {
    (window as DebugWindow).poputnogo.store.newGame(42, 'Капитан');
  });
  await page.waitForFunction(
    () =>
      (window as DebugWindow).poputnogo.store.snapshot.value?.state.seed === 42,
  );
  await page.evaluate(async () => {
    await (window as DebugWindow).poputnogo.saves.saveSlot('slot1');
    (window as DebugWindow).poputnogo.store.newGame(7, 'Другой');
  });
  await page.waitForFunction(
    () =>
      (window as DebugWindow).poputnogo.store.snapshot.value?.state.seed === 7,
  );
  await page.evaluate(async () => {
    await (window as DebugWindow).poputnogo.saves.loadSlot('slot1');
  });
  const details = await page.evaluate(() => {
    const { store, saves } = (window as DebugWindow).poputnogo;
    return {
      seed: store.snapshot.value?.state.seed,
      name: store.snapshot.value?.state.player.name,
      slots: saves.slots.value,
    };
  });
  expect(details.seed).toBe(42);
  expect(details.name).toBe('Капитан');
  expect(details.slots).toMatchObject([
    { slot: 'slot1', gameDate: { year: 1550, month: 5, dayOfMonth: 1 } },
  ]);
});
