import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

test('pier prepares provisions and adjusts crew', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startGame(page);
  const port = page.getByRole('region', { name: 'Порт' });
  await port.getByRole('button', { name: 'Пристань' }).click();
  const pier = port.getByRole('region', { name: 'Пристань' });
  await expect(pier.getByText(/при нынешнем ветре/)).toBeVisible();
  await expect(pier.getByText(/Провизия с запасом/)).toBeVisible();
  await pier.getByRole('spinbutton').last().fill('10');
  await pier.getByRole('button', { name: 'Продать' }).click();
  await expect(pier.getByText(/есть 0/)).toBeVisible();
  await pier.getByRole('button', { name: 'Докупить до нормы' }).click();
  await expect(
    pier.getByRole('button', { name: 'Докупить до нормы' }),
  ).toBeDisabled();
  const crew = pier.getByText(/Матросов:/);
  await expect(crew).toContainText('8 / 12');
  await pier.getByRole('button', { name: 'Уволить' }).click();
  await expect(crew).toContainText('7 / 12');
  await pier.getByRole('button', { name: 'Нанять' }).click();
  await expect(crew).toContainText('8 / 12');
  const box = await port.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y + box!.height).toBeLessThanOrEqual(720);
});
