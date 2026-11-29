import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

type App = { store: import('../src/store/ClientStore').ClientStore };

test('compass shows local wind, ship heading, and useful course colors', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startGame(page);
  await page.getByRole('button', { name: 'Выйти в море' }).click();
  await expect(page.locator('.port-screen')).toHaveCount(0);
  const compass = page.getByRole('complementary', { name: 'Компас' });
  await expect(compass).toBeVisible();

  await page.evaluate(() => {
    const store = (window as typeof window & { poputnogo: App }).poputnogo
      .store;
    store.setPaused(true);
  });
  await page.waitForTimeout(150);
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
          ship: { ...snapshot.state.player.ship, heading: 120 },
        },
        wind: {
          regions: Object.fromEntries(
            Object.entries(snapshot.state.wind.regions).map(([id, region]) => [
              id,
              { ...region, fromDeg: 0 },
            ]),
          ),
        },
      },
      events: [],
    };
  });

  await expect(compass.locator('.compass-course')).toHaveText('Бакштаг ×1.0');
  await expect(compass.locator('.compass-wind-arrow')).toHaveAttribute(
    'transform',
    'rotate(180 80 80)',
  );
  await expect(compass.locator('.compass-ship-arrow')).toHaveAttribute(
    'transform',
    'rotate(120 80 80)',
  );
  expect(await compass.locator('svg > path').count()).toBe(24);
  const fills = await compass
    .locator('svg > path')
    .evaluateAll((paths) => paths.map((path) => path.getAttribute('fill')));
  expect(new Set(fills).size).toBeGreaterThan(2);
  expect(fills[0]).toMatch(/^hsl\(6 /);
  expect(fills[12]).toMatch(/^hsl\(110 /);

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
          ship: { ...snapshot.state.player.ship, heading: 0 },
        },
      },
    };
  });
  await expect(compass.locator('.compass-course')).toHaveText(
    'Против ветра ×0.15',
  );
  const box = await compass.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(1280);
  expect(box!.y + box!.height).toBeLessThanOrEqual(720);
});
