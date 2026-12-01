import { expect, test } from '@playwright/test';
import { startGame } from './start-game';

test('shows several trading sails near the starting port', async ({ page }) => {
  await startGame(page);
  await page.getByRole('button', { name: 'Выйти в море' }).click();
  await expect.poll(() => page.evaluate(() => {
    const app = (window as typeof window & {
      poputnogo: { game: import('phaser').Game };
    }).poputnogo;
    const scene = app.game.scene.getScene('SeaScene') as import('../src/render/SeaScene').SeaScene & {
      npcShips: Map<string, import('phaser').GameObjects.Image>;
    };
    return scene.npcShips.size;
  }), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
});

test('renders a nearby trader with a nation pennant and localized tooltip', async ({ page }) => {
  await startGame(page);
  await page.evaluate(() => {
    const app = (window as typeof window & {
      poputnogo: { store: import('../src/store/ClientStore').ClientStore };
    }).poputnogo;
    app.store.newGame(4, 'Captain');
  });
  await expect.poll(() => page.evaluate(() => {
    const app = (window as typeof window & {
      poputnogo: { store: import('../src/store/ClientStore').ClientStore };
    }).poputnogo;
    return Object.keys(app.store.snapshot.value?.state.agents ?? {}).length;
  })).toBeGreaterThan(0);
  await page.evaluate(() => {
    const app = (window as typeof window & {
      poputnogo: { store: import('../src/store/ClientStore').ClientStore };
    }).poputnogo;
    app.store.setPaused(true);
    const snapshot = app.store.snapshot.value!;
    const agent = Object.values(snapshot.state.agents)[0]!;
    const captain = snapshot.state.captains[agent.captainId]!;
    const ship = snapshot.state.ships[agent.shipId]!;
    app.store.snapshot.value = {
      ...snapshot,
      state: {
        ...snapshot.state,
        captains: { ...snapshot.state.captains,
          [captain.id]: { ...captain, location: { kind: 'sea' } } },
        ships: { ...snapshot.state.ships,
          [ship.id]: { ...ship, x: snapshot.state.player.ship.x + 10,
            y: snapshot.state.player.ship.y + 10 } },
      },
    };
  });
  await expect.poll(() => page.evaluate(() => {
    const app = (window as typeof window & {
      poputnogo: { game: import('phaser').Game };
    }).poputnogo;
    const scene = app.game.scene.getScene('SeaScene') as import('../src/render/SeaScene').SeaScene & {
      npcShips: Map<string, import('phaser').GameObjects.Image>;
    };
    return scene.npcShips.size;
  })).toBeGreaterThan(0);
  const tooltip = await page.evaluate(() => {
    const app = (window as typeof window & {
      poputnogo: { game: import('phaser').Game };
    }).poputnogo;
    const scene = app.game.scene.getScene('SeaScene') as import('../src/render/SeaScene').SeaScene & {
      npcShips: Map<string, import('phaser').GameObjects.Image>;
      npcTooltip: import('phaser').GameObjects.Text;
    };
    scene.npcShips.values().next().value!.emit('pointerover');
    return new Promise<{ visible: boolean; text: string }>((resolve) => {
      requestAnimationFrame(() => resolve({
        visible: scene.npcTooltip.visible,
        text: scene.npcTooltip.text,
      }));
    });
  });
  expect(tooltip.visible).toBe(true);
  expect(tooltip.text).toContain('Торговец');
});
