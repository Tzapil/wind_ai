import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

test('draws the Mediterranean map and switches coast detail on zoom', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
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
          game.textures
            .getTextureKeys()
            .some((key) => key.startsWith('coast.1.'))
        );
      }),
    )
    .toBe(true);

  const initial = await page.evaluate(() => {
    const scene = (
      window as typeof window & { poputnogo: { game: import('phaser').Game } }
    ).poputnogo.game.scene.getScene('SeaScene');
    return {
      markerCount: scene.children.list.filter(
        (child) =>
          child.type === 'Image' && child.texture.key === 'port.marker',
      ).length,
      labels: scene.children.list
        .filter((child) => child.type === 'Text')
        .map((child) => (child as import('phaser').GameObjects.Text).text),
    };
  });
  expect(initial.markerCount).toBe(13);
  expect(initial.labels).toContain('Афины (Пирей)');
  expect(initial.labels).toContain('Стамбул');
  expect(initial.labels).toContain('Биргу');

  await page.evaluate(() => {
    const scene = (
      window as typeof window & { poputnogo: { game: import('phaser').Game } }
    ).poputnogo.game.scene.getScene('SeaScene');
    scene.cameras.main.setZoom(4);
    scene.cameras.main.centerOn(2700, -4600);
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const game = (
          window as typeof window & {
            poputnogo: { game: import('phaser').Game };
          }
        ).poputnogo.game;
        const keys = game.textures.getTextureKeys();
        return (
          keys.some((key) => key.startsWith('coast.0.')) &&
          !keys.some((key) => key.startsWith('coast.1.'))
        );
      }),
    )
    .toBe(true);
});
