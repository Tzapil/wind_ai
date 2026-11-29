import { expect, test } from '@playwright/test';

test('session results are visible in the menu and export as JSON', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Новая игра' }).click();
  await page.getByLabel('Имя капитана').fill('Мария');
  await page.getByRole('button', { name: 'Начать игру' }).click();
  await expect(page.getByRole('region', { name: 'Порт' })).toBeVisible();
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByRole('button', { name: 'Итоги сессии' }).click();
  await expect(page.getByText('Время сессии')).toBeVisible();
  await expect(page.getByText('Завершено рейсов')).toBeVisible();
  await expect(page.getByText('Цель достигнута через')).toBeVisible();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать итоги JSON' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^poputnogo-vetra-telemetry-.*\.json$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const report = JSON.parse(Buffer.concat(chunks).toString()) as { version: number; voyages: unknown[] };
  expect(report.version).toBe(1);
  expect(report.voyages).toEqual([]);
});
