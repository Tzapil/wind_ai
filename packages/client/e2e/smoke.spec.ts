import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

test.use({ deviceScaleFactor: 2 });

test('loads manifest textures and all sail frames before the sea scene starts', async ({
  page,
}) => {
  await startGame(page);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const game = (
          window as typeof window & {
            poputnogo: { game: import('phaser').Game };
          }
        ).poputnogo.game;
        return (
          game.scene.isActive('SeaScene') &&
          game.textures.exists('ship.tartana.top')
        );
      }),
    )
    .toBe(true);
  const frameNames = await page.evaluate(() => {
    const game = (
      window as typeof window & { poputnogo: { game: import('phaser').Game } }
    ).poputnogo.game;
    return game.textures.get('ship.tartana.top').getFrameNames();
  });
  expect(frameNames).toEqual(['0', '1', '2']);
});

test('shows a fullscreen canvas and localized HUD', async ({ page }) => {
  await startGame(page);
  await expect(page.locator('#game canvas')).toBeVisible();
  await expect(page.locator('.hud-brand')).toHaveText('Попутного ветра');
  await expect(page).toHaveTitle('Попутного ветра');
  const canvasBounds = await page.locator('#game canvas').boundingBox();
  expect(canvasBounds?.width).toBe(page.viewportSize()?.width);
  expect(canvasBounds?.height).toBe(page.viewportSize()?.height);
  await expect(page.locator('#game canvas')).toHaveJSProperty(
    'width',
    (page.viewportSize()?.width ?? 0) * 2,
  );
});

test('resizes at device pixel ratio and routes clicks around the panel', async ({
  page,
}) => {
  await startGame(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  const canvas = page.locator('#game canvas');
  await expect(canvas).toHaveJSProperty('width', 2560);
  await expect(canvas).toHaveJSProperty('height', 1440);
  expect(await canvas.boundingBox()).toMatchObject({
    width: 1280,
    height: 720,
  });

  await page.evaluate(() => {
    const debug = window as typeof window & {
      poputnogo: { game: import('phaser').Game };
      seaClicks: number;
    };
    debug.seaClicks = 0;
    debug.poputnogo.game.scene
      .getScene('SeaScene')
      .input.on('pointerdown', () => debug.seaClicks++);
  });

  await page.mouse.click(30, 100);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as typeof window & { seaClicks: number }).seaClicks,
      ),
    )
    .toBe(1);
  await page.locator('.port-screen').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as typeof window & { seaClicks: number }).seaClicks,
      ),
    )
    .toBe(1);
});
