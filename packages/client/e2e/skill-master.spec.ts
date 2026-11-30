import { expect, test } from '@playwright/test';
import { startGame } from './start-game';

type App = { store: import('../src/store/ClientStore').ClientStore };

test('skill master buys Shrewd Trader and shows its sale bonus', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startGame(page);
  await page.evaluate(async () => {
    const store = (window as typeof window & { poputnogo: App }).poputnogo.store;
    store.setPaused(true);
    const save = await store.requestSave();
    const captain = save.state.captains[save.state.playerCaptainId]!;
    captain.skills.trading = { level: 5, xp: 951, maxLevel: 5, master: false };
    captain.abilityPoints = 1;
    await store.loadSave(save);
    store.setPaused(false);
  });
  await page.getByRole('button', { name: 'Мастер навыков' }).click();
  const master = page.getByRole('region', { name: 'Мастер навыков' });
  await expect(master.getByText('Очки спецумений: 1')).toBeVisible();
  await master.locator('.skill-ability').filter({ hasText: 'Ловкий торгаш' })
    .getByRole('button', { name: 'Изучить за 100 серебра' }).click();
  await expect(master.getByText('Ловкий торгаш: +3.0%')).toBeVisible();
  await expect(master.getByText('Очки спецумений: 0')).toBeVisible();
});
