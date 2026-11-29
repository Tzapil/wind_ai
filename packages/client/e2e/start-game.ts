import type { Page } from '@playwright/test';

/** Starts a fresh world through the same menu shown to players. */
export async function startGame(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Новая игра' }).click();
  await page.getByLabel('Имя капитана').fill('Капитан');
  await page.getByRole('button', { name: 'Начать игру' }).click();
  await page.getByRole('region', { name: 'Порт' }).waitFor();
}
