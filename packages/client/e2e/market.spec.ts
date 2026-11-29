import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

test('market buys and sells cargo with live quote', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startGame(page);
  const port = page.getByRole('region', { name: 'Порт' });
  await port.getByRole('button', { name: 'Биржа' }).click();
  const market = port.getByRole('region', { name: 'Рынок' });
  await expect(market.getByText('Вино', { exact: true })).toBeVisible();
  await expect(market.getByText('Не продаётся').first()).toBeVisible();
  const rowsBefore = await market.locator('.market-row').count();
  await market.getByRole('checkbox', { name: /Скрыть товары/ }).check();
  expect(await market.locator('.market-row').count()).toBeLessThan(rowsBefore);
  await market.getByRole('checkbox', { name: /Скрыть товары/ }).uncheck();
  const list = market.locator('.market-list');
  await list.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(
    0,
  );
  await market.getByRole('button', { name: 'Купить' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Сделка: Вино' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('spinbutton', { name: 'Количество' }).fill('5');
  await dialog.getByRole('button', { name: '+1' }).click();
  await expect(
    dialog.getByRole('spinbutton', { name: 'Количество' }),
  ).toHaveValue('6');
  await dialog.getByRole('button', { name: '−1' }).click();
  await expect(
    dialog.getByRole('spinbutton', { name: 'Количество' }),
  ).toHaveValue('5');
  await expect(dialog.getByTestId('trade-total')).toContainText('сереб');
  await dialog.getByRole('button', { name: 'Купить' }).click();
  const cargo = port.getByRole('region', { name: 'Трюм' });
  await expect(cargo.getByText(/Вино · 5/)).toBeVisible();
  await cargo.getByRole('button', { name: 'Продать' }).click();
  await expect(dialog.getByText('Прибыль по себестоимости')).toBeVisible();
  await dialog.getByRole('button', { name: 'Продать' }).click();
  await expect(cargo.getByText('Трюм пуст')).toBeVisible();
  const box = await port.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y + box!.height).toBeLessThanOrEqual(720);
});
