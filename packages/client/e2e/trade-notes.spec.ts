import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

type App = { store: import('../src/store/ClientStore').ClientStore };

test('trade notes show known prices and best route in port and at sea', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startGame(page);
  const port = page.getByRole('region', { name: 'Порт' });
  await expect(port).toBeVisible();
  await page.evaluate(() =>
    (window as typeof window & { poputnogo: App }).poputnogo.store.setPaused(
      true,
    ),
  );
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const store = (window as typeof window & { poputnogo: App }).poputnogo
      .store;
    const snapshot = store.snapshot.value!;
    const athens = snapshot.state.player.notes.athens!;
    store.snapshot.value = {
      ...snapshot,
      state: {
        ...snapshot.state,
        tick: 1800,
        player: {
          ...snapshot.state.player,
          notes: {
            athens: {
              ...athens,
              seenAtTick: 0,
              goods: { ...athens.goods, grain: { buy: 12, sell: 8 } },
            },
            istanbul: {
              seenAtTick: 1200,
              goods: { grain: { buy: 16, sell: 30 } },
            },
            venice: {
              seenAtTick: 1800,
              goods: { grain: { buy: 10, sell: 14 } },
            },
          },
        },
      },
    };
  });

  await port.getByRole('button', { name: 'Торговые заметки' }).click();
  const notes = port.getByRole('region', { name: 'Торговые заметки' });
  const grain = notes.getByRole('row', { name: /Зерно/ });
  await expect(grain).toContainText('Венеция → Стамбул · +20');
  await notes
    .getByRole('checkbox', { name: /Маршруты из порта Афины/ })
    .check();
  await expect(grain).toContainText('Афины (Пирей) → Стамбул · +18');
  await notes
    .getByRole('checkbox', { name: /Маршруты из порта Афины/ })
    .uncheck();
  await expect(grain.locator('td').nth(0)).toContainText('3 дня назад');
  await expect(grain.locator('td').nth(1)).toContainText('1 день назад');
  await expect(grain.locator('td').nth(2)).toContainText('Цены неизвестны');
  await expect(grain.locator('td').nth(4)).toContainText('Сегодня');
  await expect(
    grain.locator('td').nth(1).locator('.trade-notes-best'),
  ).toContainText('Продать: 30');
  await expect(
    grain.locator('td').nth(4).locator('.trade-notes-best'),
  ).toContainText('Купить: 10');

  await page.evaluate(() => {
    const store = (window as typeof window & { poputnogo: App }).poputnogo
      .store;
    const snapshot = store.snapshot.value!;
    store.snapshot.value = {
      ...snapshot,
      state: {
        ...snapshot.state,
        player: {
          ...snapshot.state.player,
          location: { kind: 'sea' },
        },
      },
    };
  });
  await page.getByRole('button', { name: 'Капитанская книга' }).click();
  const book = page.getByRole('dialog', { name: 'Капитанская книга' });
  await expect(book.getByRole('row', { name: /Зерно/ })).toContainText(
    'Венеция → Стамбул · +20',
  );
  const bounds = await book.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(720);
  await book.getByRole('button', { name: 'Закрыть' }).click();
  await expect(book).toHaveCount(0);
});
