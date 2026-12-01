import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

test('wind strokes turn with the local wind and night shading follows game time', async ({
  page,
}) => {
  await startGame(page);
  await page.evaluate(() => {
    (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo.store.newGame(1, 'Captain');
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const app = (
          window as typeof window & {
            poputnogo: {
              game: import('phaser').Game;
              store: import('../src/store/ClientStore').ClientStore;
            };
          }
        ).poputnogo;
        return (
          app.game.scene.isActive('SeaScene') &&
          app.store.snapshot.value !== null
        );
      }),
    )
    .toBe(true);

  const inspect = () =>
    page.evaluate(() => {
      const app = (
        window as typeof window & { poputnogo: { game: import('phaser').Game } }
      ).poputnogo;
      const scene = app.game.scene.getScene('SeaScene');
      const shade = scene.children.list.find((child) => child.depth === 10) as
        import('phaser').GameObjects.Rectangle | undefined;
      const strokes = scene.children.list.find(
        (child) => child.depth === 11,
      ) as import('phaser').GameObjects.Graphics | undefined;
      return {
        alpha: shade?.alpha,
        width: shade?.width,
        height: shade?.height,
        cameraWidth: scene.cameras.main.width,
        cameraHeight: scene.cameras.main.height,
        screenLeft: shade
          ? scene.cameras.main.width / 2 +
            (shade.x - scene.cameras.main.width / 2) * scene.cameras.main.zoom
          : undefined,
        screenTop: shade
          ? scene.cameras.main.height / 2 +
            (shade.y - scene.cameras.main.height / 2) * scene.cameras.main.zoom
          : undefined,
        screenWidth: shade
          ? shade.displayWidth * scene.cameras.main.zoom
          : undefined,
        screenHeight: shade
          ? shade.displayHeight * scene.cameras.main.zoom
          : undefined,
        commands: strokes?.commandBuffer,
      };
    });

  await page.evaluate(() => {
    const app = (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo;
    app.store.setPaused(true);
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const app = (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo;
    const snapshot = app.store.snapshot.value!;
    app.store.snapshot.value = {
      ...snapshot,
      tick: 21 * 25,
      state: {
        ...snapshot.state,
        tick: 21 * 25,
        wind: {
          regions: Object.fromEntries(
            Object.entries(snapshot.state.wind.regions).map(([id, region]) => [
              id,
              { ...region, fromDeg: 0 },
            ]),
          ),
        },
      },
    };
  });
  await expect.poll(async () => (await inspect()).alpha).toBeCloseTo(0.45);
  await expect(page.getByRole('img', { name: 'Ночь' })).toBeVisible();
  const north = await inspect();
  expect(north.width).toBe(north.cameraWidth);
  expect(north.height).toBe(north.cameraHeight);
  expect(north.screenLeft).toBeCloseTo(0);
  expect(north.screenTop).toBeCloseTo(0);
  expect(north.screenWidth).toBeCloseTo(north.cameraWidth);
  expect(north.screenHeight).toBeCloseTo(north.cameraHeight);
  expect(north.commands?.length).toBeGreaterThan(150);

  await page.evaluate(() => {
    const store = (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo.store;
    const snapshot = store.snapshot.value!;
    store.snapshot.value = {
      ...snapshot,
      state: {
        ...snapshot.state,
        wind: {
          regions: Object.fromEntries(
            Object.entries(snapshot.state.wind.regions).map(([id, region]) => [
              id,
              { ...region, fromDeg: 90 },
            ]),
          ),
        },
      },
    };
  });
  await expect
    .poll(async () => JSON.stringify((await inspect()).commands))
    .not.toBe(JSON.stringify(north.commands));

  await page.evaluate(() => {
    const store = (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo.store;
    const snapshot = store.snapshot.value!;
    store.snapshot.value = {
      ...snapshot,
      tick: 12 * 25,
      state: { ...snapshot.state, tick: 12 * 25 },
    };
  });
  await expect.poll(async () => (await inspect()).alpha).toBe(0);
  await expect(page.getByRole('img', { name: 'День' })).toBeVisible();
});
