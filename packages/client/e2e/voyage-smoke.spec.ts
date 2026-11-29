import { expect, test } from '@playwright/test';
import { startGame } from './start-game';

type App = {
  game: import('phaser').Game;
  store: import('../src/store/ClientStore').ClientStore;
};

test('new game trades across the sea and resumes with the same silver', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await startGame(page);
  const port = page.getByRole('region', { name: 'Порт' });
  const startingSilver = await page.evaluate(
    () =>
      (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot
        .value!.state.player.silver,
  );

  await port.getByRole('button', { name: 'Биржа' }).click();
  await port
    .getByRole('region', { name: 'Рынок' })
    .locator('.market-row')
    .filter({ hasText: 'Вино' })
    .getByRole('button', { name: 'Купить' })
    .click();
  const buy = page.getByRole('dialog', { name: 'Сделка: Вино' });
  await buy.getByRole('spinbutton', { name: 'Количество' }).fill('20');
  await buy.getByRole('button', { name: 'Купить' }).click();
  await expect(
    port.getByRole('region', { name: 'Трюм' }).getByText(/Вино · 20/),
  ).toBeVisible();

  await port.getByRole('button', { name: 'Пристань' }).click();
  const pier = port.getByRole('region', { name: 'Пристань' });
  await pier.getByRole('spinbutton').last().fill('20');
  await pier.getByRole('button', { name: 'Купить', exact: true }).click();
  await expect(pier.getByText(/В трюме: 30/)).toBeVisible();
  await port.getByRole('button', { name: 'Выйти в море' }).click();
  await expect(port).toHaveCount(0);

  const marker = await page.evaluate(() => {
    const { game } = (window as typeof window & { poputnogo: App }).poputnogo;
    const ports = game.scene
      .getScene('SeaScene')
      .cache.json.get('map.ports') as {
      id: string;
      lon: number;
      lat: number;
    }[];
    const istanbul = ports.find((item) => item.id === 'istanbul')!;
    const radius = 6371;
    const phi = (istanbul.lat * Math.PI) / 180;
    return {
      x: (radius * istanbul.lon * Math.PI) / 180,
      y: -radius * Math.log(Math.tan(Math.PI / 4 + phi / 2)),
    };
  });
  await page.waitForFunction(({ x, y }) => {
    const { game } = (window as typeof window & { poputnogo: App }).poputnogo;
    return game.scene
      .getScene('SeaScene')
      .cameras.main.worldView.contains(x, y);
  }, marker);
  const click = await page.evaluate(({ x, y }) => {
    const { game } = (window as typeof window & { poputnogo: App }).poputnogo;
    const camera = game.scene.getScene('SeaScene').cameras.main;
    const ratio = game.canvas.width / game.canvas.clientWidth;
    const rect = game.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((x - camera.worldView.x) * camera.zoom) / ratio,
      y: rect.top + ((y - camera.worldView.y) * camera.zoom) / ratio,
    };
  }, marker);
  await page.mouse.click(click.x, click.y);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const ship = (window as typeof window & { poputnogo: App }).poputnogo
          .store.snapshot.value!.state.player.ship;
        return ship.routePortId;
      }),
    )
    .toBe('istanbul');
  await page.evaluate(() =>
    (window as typeof window & { poputnogo: App }).poputnogo.store.setTimeScale(
      64,
    ),
  );
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const location = (window as typeof window & { poputnogo: App })
            .poputnogo.store.snapshot.value!.state.player.location;
          return location.kind === 'port' ? location.portId : 'sea';
        }),
      { timeout: 65_000 },
    )
    .toBe('istanbul');
  await expect(port.getByRole('heading', { name: 'Стамбул' })).toBeVisible();

  await port.getByRole('button', { name: 'Биржа' }).click();
  await port
    .getByRole('region', { name: 'Трюм' })
    .getByRole('button', { name: 'Продать' })
    .click();
  const sell = page.getByRole('dialog', { name: 'Сделка: Вино' });
  await sell.getByRole('spinbutton', { name: 'Количество' }).fill('20');
  await sell.getByRole('button', { name: 'Продать' }).click();
  await expect(
    port.getByRole('region', { name: 'Трюм' }).getByText('Трюм пуст'),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as typeof window & { poputnogo: App }).poputnogo.store
            .snapshot.value!.state.player.silver,
      ),
    )
    .toBeGreaterThan(startingSilver);

  await page.getByRole('button', { name: 'Пауза' }).click();
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByRole('button', { name: 'Сохранить в слот' }).click();
  await page.getByRole('button', { name: /Слот 1/ }).click();
  await expect(
    page.getByRole('button', { name: 'Сохранить в слот' }),
  ).toBeVisible();
  const savedSilver = await page.evaluate(
    () =>
      (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot
        .value!.state.player.silver,
  );
  await page.reload();
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await expect(port.getByRole('heading', { name: 'Стамбул' })).toBeVisible();
  const restoredSilver = await page.evaluate(
    () =>
      (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot
        .value!.state.player.silver,
  );
  expect(restoredSilver).toBe(savedSilver);
});
