import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

test('follows the ship, zooms at the cursor, pans within the map, and returns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startGame(page);
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as typeof window & {
            poputnogo: { game: import('phaser').Game };
          }
        ).poputnogo.game.scene.isActive('SeaScene'),
      ),
    )
    .toBe(true);

  await expect
    .poll(() =>
      page.evaluate(() => {
        const scene = (
          window as typeof window & {
            poputnogo: { game: import('phaser').Game };
          }
        ).poputnogo.game.scene.getScene('SeaScene');
        const view = scene.cameras.main;
        const [minX, minY, maxX, maxY] = (
          scene.cache.json.get('map.coast') as { bbox: number[] }
        ).bbox;
        const fitZoom = Math.min(
          view.width / (maxX! - minX!),
          view.height / (maxY! - minY!),
        );
        return Math.abs(view.zoom - fitZoom);
      }),
    )
    .toBeLessThan(0.0001);

  await page.getByRole('button', { name: 'Выйти в море' }).click();
  await expect(page.locator('.port-screen')).toHaveCount(0);

  const camera = () =>
    page.evaluate(() => {
      const scene = (
        window as typeof window & {
          poputnogo: { game: import('phaser').Game };
        }
      ).poputnogo.game.scene.getScene('SeaScene');
      const view = scene.cameras.main;
      const athens = scene.children.list.find(
        (child) =>
          child.type === 'Image' && child.texture.key === 'port.marker',
      ) as import('phaser').GameObjects.Image;
      const underCursor = view.getWorldPoint(300, 360);
      return {
        x: view.midPoint.x,
        y: view.midPoint.y,
        zoom: view.zoom,
        cursorX: underCursor.x,
        cursorY: underCursor.y,
        athensX: athens.x,
        athensY: athens.y,
        worldX: view.worldView.x,
        worldY: view.worldView.y,
        worldRight: view.worldView.right,
        worldBottom: view.worldView.bottom,
        bounds: (scene.cache.json.get('map.coast') as { bbox: number[] }).bbox,
      };
    });

  const initial = await camera();
  await page.mouse.move(300, 360);
  await page.mouse.wheel(0, -500);
  await expect.poll(async () => (await camera()).zoom).toBeGreaterThan(0.48);
  const zoomed = await camera();
  expect(Math.abs(zoomed.cursorX - initial.cursorX)).toBeLessThan(5);
  expect(Math.abs(zoomed.cursorY - initial.cursorY)).toBeLessThan(5);

  await page.mouse.move(300, 360);
  await page.mouse.down();
  await page.mouse.move(350, 460, { steps: 2 });
  await page.mouse.up();
  const panned = await camera();
  expect(Math.abs(panned.x - zoomed.x)).toBeGreaterThan(20);
  expect(panned.worldX).toBeGreaterThanOrEqual(panned.bounds[0]! - 1);
  expect(panned.worldY).toBeGreaterThanOrEqual(panned.bounds[1]! - 1);
  expect(panned.worldRight).toBeLessThanOrEqual(panned.bounds[2]! + 1);
  expect(panned.worldBottom).toBeLessThanOrEqual(panned.bounds[3]! + 1);

  await page.getByRole('button', { name: 'К кораблю' }).click();
  await expect
    .poll(async () => Math.abs((await camera()).x - initial.athensX))
    .toBeLessThan(2);

  await page.mouse.move(300, 360);
  await page.mouse.down();
  await page.mouse.move(350, 460, { steps: 2 });
  await page.mouse.up();
  await page.keyboard.press('Space');
  await expect
    .poll(async () => Math.abs((await camera()).x - initial.athensX))
    .toBeLessThan(2);

  await page.evaluate(() => {
    const store = (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo.store;
    store.newGame(1, 'Captain');
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as typeof window & {
              poputnogo: {
                store: import('../src/store/ClientStore').ClientStore;
              };
            }
          ).poputnogo.store.snapshot.value !== null,
      ),
    )
    .toBe(true);
  await page.evaluate(() => {
    (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo.store.setPaused(true);
  });
  await page.waitForTimeout(150);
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
        player: {
          ...snapshot.state.player,
          ship: { ...snapshot.state.player.ship, x: 1000, y: -4700 },
        },
      },
    };
  });
  await expect
    .poll(async () => Math.abs((await camera()).x - 1000))
    .toBeLessThan(2);
});
