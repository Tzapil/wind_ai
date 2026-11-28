import Phaser from 'phaser';
import { BootScene } from './BootScene';
import { SeaScene } from './SeaScene';
import type { ClientStore } from '../store/ClientStore';

function pixelSize(root: HTMLElement): {
  width: number;
  height: number;
  ratio: number;
} {
  const ratio = window.devicePixelRatio || 1;
  return {
    width: Math.max(1, Math.round(root.clientWidth * ratio)),
    height: Math.max(1, Math.round(root.clientHeight * ratio)),
    ratio,
  };
}

export function createGame(root: HTMLElement, store: ClientStore): Phaser.Game {
  const initial = pixelSize(root);
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: root,
    backgroundColor: '#163c57',
    scale: {
      mode: Phaser.Scale.NONE,
      width: initial.width,
      height: initial.height,
      zoom: 1 / initial.ratio,
    },
    scene: [BootScene, new SeaScene(store)],
  });

  const resize = () => {
    const size = pixelSize(root);
    game.scale.setZoom(1 / size.ratio);
    game.scale.resize(size.width, size.height);
    // Phaser leaves an old inline size when the zoom returns to one.
    game.canvas.style.width = `${root.clientWidth}px`;
    game.canvas.style.height = `${root.clientHeight}px`;
    game.scale.refresh();
  };

  game.events.once(Phaser.Core.Events.READY, () => {
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    game.events.once(Phaser.Core.Events.DESTROY, () => observer.disconnect());
  });

  return game;
}
