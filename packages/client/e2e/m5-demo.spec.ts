import { expect, test } from '@playwright/test';
import { startGame } from './start-game';

test('M5 port voyage trade demo', async ({ page }) => {
  test.setTimeout(90_000);
  await startGame(page);
  const port = page.getByRole('region', { name: 'Порт' });
  await port.getByRole('button', { name: 'Биржа' }).click();
  await port.getByRole('region', { name: 'Рынок' }).getByRole('button', { name: 'Купить' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Сделка: Вино' });
  await dialog.getByRole('spinbutton', { name: 'Количество' }).fill('5');
  await dialog.getByRole('button', { name: 'Купить' }).click();
  await port.getByRole('button', { name: 'Выйти в море' }).click();
  await expect.poll(() => page.evaluate(() => (window as typeof window & { poputnogo: { store: import('../src/store/ClientStore').ClientStore } }).poputnogo.store.snapshot.value?.state.player.location.kind)).toBe('sea');
  await page.evaluate(() => {
    const store = (window as typeof window & { poputnogo: { store: import('../src/store/ClientStore').ClientStore } }).poputnogo.store;
    store.dispatch({ type: 'SetCourseToPort', portId: 'istanbul' });
    store.dispatch({ type: 'SetSails', level: 2 });
    store.setTimeScale(64);
  });
  await expect.poll(() => page.evaluate(() => {
    const state = (window as typeof window & { poputnogo: { store: import('../src/store/ClientStore').ClientStore } }).poputnogo.store.snapshot.value?.state;
    return state?.player.location.kind === 'port' ? state.player.location.portId : state?.player.ship.aground ? 'aground' : 'sea';
  }), { timeout: 65_000 }).toBe('istanbul');
  const destination = page.getByRole('region', { name: 'Порт' });
  await destination.getByRole('button', { name: 'Биржа' }).click();
  await destination.getByRole('region', { name: 'Трюм' }).getByRole('button', { name: 'Продать' }).click();
  await page.getByRole('dialog', { name: 'Сделка: Вино' }).getByRole('button', { name: 'Продать' }).click();
  await expect(destination.getByRole('region', { name: 'Трюм' }).getByText('Трюм пуст')).toBeVisible();
});
