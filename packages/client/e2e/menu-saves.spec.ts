import { expect, test } from '@playwright/test';

test('new game survives save, reload, and Continue', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: 'Продолжить', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Новая игра' }).click();
  await page.getByLabel('Имя капитана').fill('Мария');
  await page.getByRole('button', { name: 'Начать игру' }).click();
  await expect(page.getByRole('region', { name: 'Порт' })).toBeVisible();

  await page.getByRole('button', { name: 'Пауза' }).click();
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByRole('button', { name: 'Сохранить в слот' }).click();
  await page.getByRole('button', { name: /Слот 1/ }).click();
  await expect(page.getByRole('button', { name: 'Сохранить в слот' })).toBeVisible();

  const saved = await page.evaluate(() => {
    const store = (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo.store;
    return {
      name: store.snapshot.value?.state.player.name,
      silver: store.snapshot.value?.state.player.silver,
      tick: store.snapshot.value?.tick,
    };
  });
  await page.reload();
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Порт' })).toBeVisible();
  const restored = await page.evaluate(() => {
    const store = (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo.store;
    return {
      name: store.snapshot.value?.state.player.name,
      silver: store.snapshot.value?.state.player.silver,
      tick: store.snapshot.value?.tick,
    };
  });
  expect(restored).toEqual(saved);
});

test('overwriting a slot needs confirmation', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Новая игра' }).click();
  await page.getByLabel('Имя капитана').fill('Мария');
  await page.getByRole('button', { name: 'Начать игру' }).click();
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByRole('button', { name: 'Сохранить в слот' }).click();
  await page.getByRole('button', { name: /Слот 1/ }).click();
  await page.getByRole('button', { name: 'Сохранить в слот' }).click();
  await page.getByRole('button', { name: /Слот 1/ }).click();
  await expect(
    page.getByText('Перезаписать Слот 1? Старое сохранение будет потеряно.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Назад' }).click();
  await page.getByRole('button', { name: 'Сохранить в слот' }).click();
  await expect(page.getByRole('button', { name: /Слот 1/ })).toBeVisible();
});

test('exports and imports a game file, and reports a damaged file', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Новая игра' }).click();
  await page.getByLabel('Имя капитана').fill('Елена');
  await page.getByRole('button', { name: 'Начать игру' }).click();
  await page.getByRole('button', { name: 'Меню' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Экспорт в файл' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain('Елена');
  const filePath = await download.path();
  expect(filePath).not.toBeNull();
  await page.getByRole('button', { name: 'Выйти в главное меню' }).click();

  await page.locator('input[type="file"]').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{broken'),
  });
  await expect(page.getByRole('alert')).toContainText('повреждён');

  await page.locator('input[type="file"]').setInputFiles(filePath!);
  await expect(page.getByRole('region', { name: 'Порт' })).toBeVisible();
  const name = await page.evaluate(() => {
    const store = (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo.store;
    return store.snapshot.value?.state.player.name;
  });
  expect(name).toBe('Елена');
});

test('Escape opens and closes the game menu in port', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Новая игра' }).click();
  await page.getByLabel('Имя капитана').fill('Анна');
  await page.getByRole('button', { name: 'Начать игру' }).click();
  await expect(page.getByRole('region', { name: 'Порт' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Сохранить в слот' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Сохранить в слот' })).toHaveCount(0);
});
