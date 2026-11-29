import { startGame } from './start-game';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

type App = {
  game: import('phaser').Game;
  store: import('../src/store/ClientStore').ClientStore;
};

async function clickWorld(page: Page, x: number, y: number): Promise<void> {
  await page.waitForFunction(({ x, y }) => {
    const { game } = (window as typeof window & { poputnogo: App }).poputnogo;
    const camera = game.scene.getScene('SeaScene').cameras.main;
    return camera.worldView.contains(x, y);
  }, { x, y });
  const point = await page.evaluate(({ x, y }) => {
    const { game } = (window as typeof window & { poputnogo: App }).poputnogo;
    const camera = game.scene.getScene('SeaScene').cameras.main;
    const ratio = game.canvas.width / game.canvas.clientWidth;
    const rect = game.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((x - camera.worldView.x) * camera.zoom) / ratio,
      y: rect.top + ((y - camera.worldView.y) * camera.zoom) / ratio,
    };
  }, { x, y });
  await page.mouse.click(point.x, point.y);
}

test('sets a port course, controls the ship, and reports unreachable land', async ({ page }) => {
  await startGame(page);
  await page.evaluate(() => {
    (window as typeof window & { poputnogo: App }).poputnogo.store.newGame(1, 'Captain');
  });
  await expect.poll(() => page.evaluate(() => {
    const app = (window as typeof window & { poputnogo: App }).poputnogo;
    return app.game.scene.isActive('SeaScene') && app.store.snapshot.value !== null;
  })).toBe(true);
  await page.getByRole('button', { name: 'Выйти в море' }).click();
  await expect(page.locator('.port-screen')).toHaveCount(0);

  const istanbul = await page.evaluate(() => {
    const { game } = (window as typeof window & { poputnogo: App }).poputnogo;
    const ports = game.scene.getScene('SeaScene').cache.json.get('map.ports') as { id: string; lon: number; lat: number }[];
    const port = ports.find((item) => item.id === 'istanbul')!;
    const radius = 6371;
    const phi = port.lat * Math.PI / 180;
    return { x: radius * port.lon * Math.PI / 180, y: -radius * Math.log(Math.tan(Math.PI / 4 + phi / 2)) };
  });
  await clickWorld(page, istanbul.x, istanbul.y);
  await expect.poll(() => page.evaluate(() => {
    const app = (window as typeof window & { poputnogo: App }).poputnogo;
    const state = app.store.snapshot.value?.state;
    return state?.player.location.kind === 'sea' && state.player.ship.routePortId === 'istanbul' && state.player.ship.sails === 2;
  })).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const scene = (window as typeof window & { poputnogo: App }).poputnogo.game.scene.getScene('SeaScene');
    const route = scene.children.list.find((child) => child.type === 'Graphics' && child.depth === 4.5) as import('phaser').GameObjects.Graphics;
    return route.commandBuffer.length;
  })).toBeGreaterThan(0);

  await page.keyboard.down('a');
  await expect.poll(() => page.evaluate(() => {
    const ship = (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship;
    return { steer: ship.steer, route: ship.route.length };
  })).toEqual({ steer: -1, route: 0 });
  await page.keyboard.up('a');
  await expect.poll(() => page.evaluate(() => (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship.steer)).toBe(0);
  await page.keyboard.down('d');
  await expect.poll(() => page.evaluate(() => (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship.steer)).toBe(1);
  await page.keyboard.up('d');
  await expect.poll(() => page.evaluate(() => (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship.steer)).toBe(0);

  await page.keyboard.press('s');
  await expect.poll(() => page.evaluate(() => (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship.sails)).toBe(1);
  await page.keyboard.press('w');
  await expect.poll(() => page.evaluate(() => (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship.sails)).toBe(2);
  await page.keyboard.press('x');
  await expect.poll(() => page.evaluate(() => (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship.anchored)).toBe(true);
  await page.keyboard.press('x');
  await expect.poll(() => page.evaluate(() => (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship.anchored)).toBe(false);

  await clickWorld(page, istanbul.x, istanbul.y);
  await expect.poll(() => page.evaluate(() => (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship.routePortId)).toBe('istanbul');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship.route.length)).toBe(0);

  const sea = { x: 6371 * 25 * Math.PI / 180, y: -6371 * Math.log(Math.tan(Math.PI / 4 + 35 * Math.PI / 360)) };
  await clickWorld(page, sea.x, sea.y);
  await expect.poll(() => page.evaluate(() => {
    const ship = (window as typeof window & { poputnogo: App }).poputnogo.store.snapshot.value!.state.player.ship;
    return ship.routePortId === null && ship.route.length > 0;
  })).toBe(true);

  const land = { x: 6371 * 30 * Math.PI / 180, y: -6371 * Math.log(Math.tan(Math.PI / 4 + 39 * Math.PI / 360)) };
  await clickWorld(page, land.x, land.y);
  await expect(page.getByRole('status')).toHaveText('Курс недоступен');
});
