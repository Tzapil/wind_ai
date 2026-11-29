import { startGame } from './start-game';
import { expect, test } from '@playwright/test';

test('shows sail frames, wake, and anchor at a fixed screen size', async ({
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
      const ship = scene.children.list.find(
        (child) =>
          child.type === 'Image' &&
          (child as import('phaser').GameObjects.Image).texture.key ===
            'ship.tartana.top',
      ) as import('phaser').GameObjects.Image;
      const anchor = scene.children.list.find(
        (child) =>
          child.type === 'Image' &&
          (child as import('phaser').GameObjects.Image).texture.key ===
            'ui.anchor.icon',
      ) as import('phaser').GameObjects.Image;
      const wake = scene.children.list.find(
        (child) => child.type === 'Graphics' && child.depth === 5,
      ) as import('phaser').GameObjects.Graphics;
      return {
        frame: ship.frame.name,
        tint: ship.tintTopLeft,
        x: ship.x,
        rotation: ship.rotation,
        screenWidth:
          (ship.displayWidth * scene.cameras.main.zoom) /
          (app.game.canvas.width / app.game.canvas.clientWidth),
        anchor: anchor.visible,
        wakeCommands: wake.commandBuffer.length,
      };
    });

  expect((await inspect()).frame).toBe(0);
  expect((await inspect()).tint).not.toBe(0xffffff);
  expect((await inspect()).anchor).toBe(true);
  await page.evaluate(() => {
    (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo.store.setPaused(true);
  });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const app = (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo;
    const snapshot = app.store.snapshot.value!;
    app.store.prevSnapshot.value = null;
    app.store.snapshot.value = {
      ...snapshot,
      state: {
        ...snapshot.state,
        player: {
          ...snapshot.state.player,
          location: { kind: 'sea' },
          ship: { ...snapshot.state.player.ship, sails: 2, anchored: false },
        },
      },
    };
  });
  await expect.poll(async () => (await inspect()).frame).toBe(2);
  expect((await inspect()).anchor).toBe(false);
  const originalWidth = (await inspect()).screenWidth;
  await page.evaluate(() => {
    const app = (
      window as typeof window & { poputnogo: { game: import('phaser').Game } }
    ).poputnogo;
    app.game.scene.getScene('SeaScene').cameras.main.setZoom(2);
  });
  await expect
    .poll(async () => (await inspect()).screenWidth)
    .toBeCloseTo(originalWidth, 0);

  await page.evaluate(() => {
    const app = (
      window as typeof window & {
        poputnogo: { store: import('../src/store/ClientStore').ClientStore };
      }
    ).poputnogo;
    const previous = app.store.snapshot.value!;
    app.store.prevSnapshot.value = previous;
    app.store.snapshot.value = {
      ...previous,
      tick: previous.tick + 1,
      state: {
        ...previous.state,
        player: {
          ...previous.state.player,
          ship: {
            ...previous.state.player.ship,
            x: previous.state.player.ship.x + 2,
            heading: 90,
          },
        },
      },
    };
  });
  await expect
    .poll(async () => (await inspect()).wakeCommands)
    .toBeGreaterThan(0);
  await expect
    .poll(async () => (await inspect()).rotation)
    .toBeCloseTo(Math.PI / 2, 1);
});
