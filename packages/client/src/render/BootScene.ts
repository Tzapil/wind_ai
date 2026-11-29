import Phaser from 'phaser';
import { asset, assetKeys, setAssetManifest } from '../assets/manifest';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('BootScene');
  }

  preload(): void {
    this.load.json(
      'asset.manifest',
      `${import.meta.env.BASE_URL}assets/manifest.json`,
    );
    this.load.json('map.coast', `${import.meta.env.BASE_URL}data/coast.json`);
    this.load.json('map.ports', `${import.meta.env.BASE_URL}data/ports.json`);
    this.load.json('map.wind', `${import.meta.env.BASE_URL}data/wind.json`);
    this.load.json(
      'map.straits',
      `${import.meta.env.BASE_URL}data/straits.json`,
    );
  }

  create(): void {
    setAssetManifest(this.cache.json.get('asset.manifest'));
    for (const key of assetKeys()) {
      const entry = asset(key);
      if (entry.frames) {
        this.load.spritesheet(key, entry.url, {
          frameWidth: entry.frames.width,
          frameHeight: entry.frames.height,
          endFrame: entry.frames.count - 1,
        });
      } else {
        this.load.image(key, entry.url);
      }
    }
    this.load.once(Phaser.Loader.Events.COMPLETE, () =>
      this.scene.start('SeaScene'),
    );
    this.load.start();
  }
}
