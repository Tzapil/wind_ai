import { expect, test } from '@playwright/test';
import { startGame } from './start-game';

type App = { store: import('../src/store/ClientStore').ClientStore };

test('town hall chooses a nation, grants a title, and updates duty after a donation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startGame(page);
  await page.getByRole('button', { name: 'Ратуша' }).click();
  const hall = page.getByRole('region', { name: 'Ратуша' });
  await expect(hall.getByText('Титул: Простолюдин')).toBeVisible();
  await hall.getByRole('button', { name: 'Османская держава' }).click();
  await expect.poll(() => page.evaluate(() =>
    (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!
      .state.captains.cap_1!.nationId)).toBe('ottoman');

  await page.evaluate(async () => {
    const store = (window as typeof window & { poputnogo: App }).poputnogo.store;
    store.setPaused(true);
    const save = await store.requestSave();
    const state = save.state as import('@poputnogo-vetra/core').WorldState;
    state.player.location = { kind: 'port', portId: 'istanbul' };
    state.player.silver = 5000;
    state.captains.cap_1!.location = state.player.location;
    state.captains.cap_1!.silver = 5000;
    state.captains.cap_1!.fame = 50;
    state.captains.cap_1!.friendship.ottoman = 29;
    await store.loadSave(save);
  });
  await page.getByRole('button', { name: 'Ратуша' }).click();
  const capitalHall = page.getByRole('region', { name: 'Ратуша' });
  await expect(capitalHall.getByText('Пошлина: 12%')).toBeVisible();
  await capitalHall.getByRole('button', { name: /Получить титул за/ }).click();
  await expect(capitalHall.getByText('Титул: Азаб')).toBeVisible();
  await capitalHall.getByRole('button', { name: /Пожертвовать за/ }).click();
  await expect(capitalHall.getByText('Дружба: 30')).toBeVisible();
  await expect(capitalHall.getByText('Пошлина: 7%')).toBeVisible();
});
