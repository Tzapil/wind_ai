import Phaser from 'phaser';
import { render } from 'preact';
import { App } from './ui/App';
import { t } from './i18n/t';
import { BrowserSaves } from './store/BrowserSaves';
import { ClientStore } from './store/ClientStore';
import './style.css';

const gameRoot = document.querySelector<HTMLDivElement>('#game');
const uiRoot = document.querySelector<HTMLDivElement>('#ui');

if (!gameRoot || !uiRoot) {
  throw new Error('Missing application roots');
}

document.title = t('ui.title');

const store = new ClientStore();
const saves = new BrowserSaves(store);
void saves.refreshSlots().catch(() => {
  saves.error.value = t('ui.save.loadError');
});
if (import.meta.env.DEV) {
  Object.assign(window, { poputnogo: { store, saves } });
}

new Phaser.Game({
  type: Phaser.AUTO,
  parent: gameRoot,
  backgroundColor: '#163c57',
  scale: {
    mode: Phaser.Scale.RESIZE,
    width: window.innerWidth,
    height: window.innerHeight,
  },
  scene: {},
});

render(<App />, uiRoot);
