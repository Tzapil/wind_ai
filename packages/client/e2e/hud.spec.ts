import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

type App = { store: import('../src/store/ClientStore').ClientStore };

test('HUD fits 1280×720 and controls time and sails', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startGame(page);
  const top = page.locator('.hud-top');
  const goal = page.locator('.hud-goal');
  const ship = page.locator('.hud-ship');
  await expect(top).toBeVisible();
  await expect(page.getByRole('button', { name: '×2' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '×2' })).toHaveAttribute(
    'title',
    'Ускорение доступно только в открытом море',
  );
  await page.getByRole('button', { name: 'Выйти в море' }).click();
  await expect(goal).toContainText('5 000 серебра');
  await expect(ship).toContainText('8 / 12');
  await expect(ship).toContainText('10 / 60');
  const boxes = await Promise.all(
    [top, goal, ship].map((item) => item.boundingBox()),
  );
  for (const box of boxes) {
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(1280);
    expect(box!.y + box!.height).toBeLessThanOrEqual(720);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    1280,
  );
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(
    720,
  );

  const pause = page.getByRole('button', { name: 'Пауза' });
  await pause.click();
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(150);
  const frozenTick = await page.evaluate(
    () =>
      (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot
        .value!.tick,
  );
  await page.waitForTimeout(250);
  expect(
    await page.evaluate(
      () =>
        (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot
          .value!.tick,
    ),
  ).toBe(frozenTick);
  await pause.click();
  await expect(page.getByRole('button', { name: '×2' })).toBeEnabled();
  await page.getByRole('button', { name: '×2' }).click();
  await expect(page.getByRole('button', { name: '×2' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Половина' }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as typeof window & { poputnogo: App }).poputnogo.store
            .snapshot.value!.state.player.ship.sails,
      ),
    )
    .toBe(1);
});

test('shows goal completion and event toasts', async ({ page }) => {
  await startGame(page);
  await page.getByRole('button', { name: 'Выйти в море' }).click();
  await expect(page.locator('.hud-goal')).toBeVisible();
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
          silver: 5000,
          ship: { ...snapshot.state.player.ship, provisions: 1 },
        },
        goals: { pinnaceSavingsReached: true },
      },
      events: [
        { type: 'GoalReached', goalId: 'pinnace_savings' },
        { type: 'PortEntered', portId: 'athens' },
        { type: 'RanAground' },
        { type: 'ProvisionsExhausted' },
        { type: 'CrewDeserted', count: 2 },
        {
          type: 'TradeProfit',
          portId: 'athens',
          goodId: 'grain',
          qty: 5,
          profit: 125,
          originPortId: 'venice',
          tags: ['trade'],
        },
      ],
    };
  });
  await expect(
    page.getByText('Поздравляем! Вы накопили на пинас и первый рейс.'),
  ).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Корабль сел на мель' }),
  ).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Прибыли в порт Афины' }),
  ).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Провизия закончилась' }),
  ).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: '2 матроса покинули экипаж' }),
  ).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Прибыль от сделки: 125' }),
  ).toBeVisible();
  await expect(page.locator('.hud-provisions.critical')).toBeVisible();
  await page.getByRole('button', { name: 'Продолжить плавание' }).click();
  await expect(
    page.getByText('Поздравляем! Вы накопили на пинас и первый рейс.'),
  ).toHaveCount(0);
});
