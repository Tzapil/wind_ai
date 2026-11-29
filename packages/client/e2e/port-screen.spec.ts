import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

type App = { store: import('../src/store/ClientStore').ClientStore };

test('port screen shows port and nation, opens building placeholders, and leaves port', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startGame(page);
  const screen = page.getByRole('region', { name: 'Порт' });
  await expect(screen).toBeVisible();
  await expect(
    screen.getByRole('heading', { name: 'Афины (Пирей)' }),
  ).toBeVisible();
  await expect(screen.getByText('Независимый порт')).toBeVisible();
  await expect(screen.locator('img')).toHaveAttribute(
    'src',
    /port-athens-bg\.png$/,
  );
  await expect(screen.getByRole('button', { name: 'Верфь' })).toBeDisabled();
  await expect(screen.getByRole('button', { name: 'Верфь' })).toHaveAttribute(
    'title',
    'Появится позже',
  );
  await screen.getByRole('button', { name: 'Биржа' }).click();
  await expect(screen.getByRole('button', { name: 'Биржа' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await screen.getByRole('button', { name: 'Пристань' }).click();
  await expect(
    screen.getByRole('button', { name: 'Пристань' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await screen.getByRole('button', { name: 'Торговые заметки' }).click();
  await expect(
    screen.getByRole('button', { name: 'Торговые заметки' }),
  ).toHaveAttribute('aria-pressed', 'true');

  const box = await screen.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(1280);
  expect(box!.y + box!.height).toBeLessThanOrEqual(720);

  await screen.getByRole('button', { name: 'Выйти в море' }).click();
  await expect(screen).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as typeof window & { poputnogo: App }).poputnogo.store
            .snapshot.value!.state.player.location.kind,
      ),
    )
    .toBe('sea');

  await page.evaluate(() => {
    const store = (window as typeof window & { poputnogo: App }).poputnogo
      .store;
    store.setPaused(true);
    const snapshot = store.snapshot.value!;
    store.snapshot.value = {
      ...snapshot,
      state: {
        ...snapshot.state,
        player: {
          ...snapshot.state.player,
          location: { kind: 'port', portId: 'istanbul' },
        },
      },
      events: [{ type: 'PortEntered', portId: 'istanbul' }],
    };
  });
  await expect(screen.getByRole('heading', { name: 'Стамбул' })).toBeVisible();
  await expect(screen.getByText('Османская держава')).toBeVisible();
  await expect(screen.locator('img')).toHaveAttribute(
    'src',
    /port-istanbul-bg\.png$/,
  );
});
