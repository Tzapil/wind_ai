import { render } from 'preact';
import { App } from './ui/App';
import { t } from './i18n/t';
import { createGame } from './render/createGame';
import { SeaScene } from './render/SeaScene';
import { BrowserSaves } from './store/BrowserSaves';
import { ClientStore } from './store/ClientStore';
import { PlaytestTelemetry } from './store/PlaytestTelemetry';
import './style.css';

const gameRoot = document.querySelector<HTMLDivElement>('#game');
const uiRoot = document.querySelector<HTMLDivElement>('#ui');

if (!gameRoot || !uiRoot) {
  throw new Error('Missing application roots');
}

document.title = t('ui.title');

const store = new ClientStore();
const saves = new BrowserSaves(store);
const telemetry = new PlaytestTelemetry(store);
const game = createGame(gameRoot, store);
void saves.refreshSlots().catch(() => {
  saves.error.value = t('ui.save.loadError');
});
if (import.meta.env.DEV) {
  Object.assign(window, { poputnogo: { store, saves, telemetry, game } });
}

render(
  <App
    store={store}
    saves={saves}
    telemetry={telemetry}
    getFps={() => game.loop.actualFps}
    onReturnToShip={() =>
      (game.scene.getScene('SeaScene') as SeaScene).returnToShip()
    }
  />,
  uiRoot,
);
