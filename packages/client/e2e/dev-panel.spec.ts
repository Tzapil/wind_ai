import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { startGame } from './start-game';

test('developer panel changes the world and exports its replay journal', async ({ page }) => {
  await startGame(page);
  await page.keyboard.press('Backquote');
  const panel = page.getByRole('complementary', { name: 'Панель разработчика' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Порт').selectOption('venice');
  await panel.getByRole('button', { name: 'Телепортировать' }).click();
  await expect(page.getByRole('region', { name: 'Порт' })).toContainText('Венеция');
  await panel.getByLabel('Добавить серебро').fill('321');
  await panel.getByRole('button', { name: 'Добавить', exact: true }).click();
  await panel.getByLabel('Направление ветра, °').fill('75');
  await panel.getByRole('button', { name: 'Установить ветер' }).click();
  await panel.getByLabel('Навигационная сетка').check();
  await panel.getByLabel('Путь A*').check();
  await expect(panel.getByText('Хэш состояния')).toBeVisible();
  const speedBonus = panel.getByRole('checkbox', { name: '+20% к скорости' });
  await speedBonus.check();
  await expect(speedBonus).toBeChecked();
  await expect(panel.getByText('debug: speed-20')).toBeVisible();
  await expect(panel.getByText('8,4')).toBeVisible();
  await speedBonus.uncheck();
  await expect(panel.getByText('debug: speed-20')).toHaveCount(0);
  const downloadPromise = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Скачать пакет воспроизведения' }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).not.toBeNull();
  const bundle = JSON.parse(readFileSync(path!, 'utf8')) as {
    seed: number;
    commandLog: { command: { type: string } }[];
    initialSave: unknown;
    save: unknown;
    finalHash: string;
  };
  expect(bundle.commandLog.map((entry) => entry.command.type)).toEqual(
    expect.arrayContaining(['DevTeleport', 'DevAddSilver', 'DevSetWind', 'DevSetSpeedBonus']),
  );
  expect(bundle.initialSave).toBeTruthy();
  expect(bundle.save).toBeTruthy();
  expect(bundle.finalHash).toMatch(/^[0-9a-f]{16}$/);
});
