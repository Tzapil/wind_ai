import { expect, test } from '@playwright/test';
import { startGame } from './start-game';

type App = { store: import('../src/store/ClientStore').ClientStore };

test('shipyard buys a named pinnace and shows its new speed, hold and experience', async ({ page }) => {
  await startGame(page);
  await page.evaluate(async () => {
    const store = (window as typeof window & { poputnogo: App }).poputnogo.store;
    store.setPaused(true);
    const save = await store.requestSave();
    const state = save.state as import('@poputnogo-vetra/core').WorldState;
    state.player.silver = 5000;
    state.captains.cap_1!.silver = 5000;
    state.captains.cap_1!.titleLevel = 2;
    state.captains.cap_1!.skills.navigation!.level = 10;
    state.captains.cap_1!.modVersion += 1;
    await store.loadSave(save);
  });
  await page.getByRole('button', { name: 'Верфь' }).click();
  const yard = page.getByRole('region', { name: 'Верфь' });
  await expect(yard.getByText(/Трюм: 160 →/)).toBeVisible();
  await yard.getByLabel('Имя нового корабля').fill('Санта-Лючия');
  await yard.getByRole('button', { name: 'Купить и продать старый' }).click();
  await expect(yard.getByText('Ваш корабль: Пинас «Санта-Лючия»')).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const state = (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state;
    return { type: state.player.ship.typeId, silver: state.player.silver,
      name: state.ships[state.captains[state.playerCaptainId]!.shipId!]!.name };
  })).toEqual({ type: 'pinnace', silver: 1000, name: 'Санта-Лючия' });
  await expect(yard.getByText(/Манёвренность: уровень 1, опыт 0/)).toBeVisible();
});
