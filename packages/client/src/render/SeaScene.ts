import Phaser from 'phaser';
import { z } from 'zod';
import { asset } from '../assets/manifest';
import { t } from '../i18n/t';
import { MapLand } from './MapLand';

const bboxSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);
const coastSchema = z.object({
  bbox: bboxSchema,
  lods: z.tuple([
    z.object({
      polygons: z.array(
        z
          .array(z.number())
          .min(6)
          .refine((points) => points.length % 2 === 0),
      ),
    }),
    z.object({
      polygons: z.array(
        z
          .array(z.number())
          .min(6)
          .refine((points) => points.length % 2 === 0),
      ),
    }),
  ]),
});
const portSchema = z.object({
  id: z.enum(['athens', 'istanbul', 'alexandria', 'beirut', 'venice']),
  lon: z.number(),
  lat: z.number(),
});
const straitsSchema = z.record(
  z.string(),
  z.array(z.tuple([z.number(), z.number()])),
);

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;
const WATER = 0x97b4ae;
const INK = 0x675c46;
const MAP_PADDING_KM = 2000;

function project(lon: number, lat: number): { x: number; y: number } {
  const phi = lat * DEG_TO_RAD;
  return {
    x: EARTH_RADIUS_KM * lon * DEG_TO_RAD,
    y: -EARTH_RADIUS_KM * Math.log(Math.tan(Math.PI / 4 + phi / 2)),
  };
}

export class SeaScene extends Phaser.Scene {
  private land: MapLand | undefined;
  private markers: {
    image: Phaser.GameObjects.Image;
    label: Phaser.GameObjects.Text;
    x: number;
    y: number;
  }[] = [];
  private pixelRatio = 1;

  constructor() {
    super('SeaScene');
  }

  create(): void {
    const coast = coastSchema.parse(this.cache.json.get('map.coast'));
    const ports = z.array(portSchema).parse(this.cache.json.get('map.ports'));
    const straits = straitsSchema.parse(this.cache.json.get('map.straits'));
    const [minX, minY, maxX, maxY] = coast.bbox;
    const width = maxX - minX;
    const height = maxY - minY;

    this.cameras.main.setBackgroundColor(WATER);
    this.add
      .tileSprite(
        minX - MAP_PADDING_KM,
        minY - MAP_PADDING_KM,
        width + 2 * MAP_PADDING_KM,
        height + 2 * MAP_PADDING_KM,
        asset('map.paper.texture').key,
      )
      .setOrigin(0)
      .setTint(WATER)
      .setDepth(0);
    this.land = new MapLand(this, coast);

    const grid = this.add.graphics().setDepth(2);
    grid.lineStyle(1.5, INK, 0.28);
    for (let lon = -10; lon <= 35; lon += 5) {
      const x = project(lon, 0).x;
      grid.lineBetween(x, minY, x, maxY);
    }
    for (let lat = 30; lat <= 45; lat += 5) {
      const y = project(0, lat).y;
      grid.lineBetween(minX, y, maxX, y);
    }

    const channels = this.add.graphics().setDepth(3);
    channels.lineStyle(6, WATER, 1);
    for (const points of Object.values(straits)) {
      if (points.length < 2) continue;
      channels.beginPath();
      const first = project(points[0]![0], points[0]![1]);
      channels.moveTo(first.x, first.y);
      for (const [lon, lat] of points.slice(1)) {
        const point = project(lon, lat);
        channels.lineTo(point.x, point.y);
      }
      channels.strokePath();
    }

    for (const port of ports) {
      const { x, y } = project(port.lon, port.lat);
      const markerAsset = asset('port.marker');
      const image = this.add
        .image(x, y, markerAsset.key)
        .setOrigin(...markerAsset.anchor)
        .setDepth(4);
      const label = this.add
        .text(x, y, t(`ports.${port.id}.name`), {
          fontFamily: 'PT Serif',
          fontSize: '18px',
          color: '#382e25',
          stroke: '#efe0b7',
          strokeThickness: 4,
        })
        .setDepth(4);
      this.markers.push({ image, label, x, y });
    }

    this.pixelRatio =
      this.game.canvas.width / this.game.canvas.clientWidth || 1;
    const fit = () => this.fitMap(coast.bbox);
    fit();
    this.scale.on(Phaser.Scale.Events.RESIZE, fit);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, fit);
      this.land?.destroy();
      this.land = undefined;
      this.markers = [];
    });
  }

  update(): void {
    const camera = this.cameras.main;
    this.pixelRatio =
      this.game.canvas.width / this.game.canvas.clientWidth || 1;
    this.land?.update(camera, this.pixelRatio);
    const scale = this.pixelRatio / camera.zoom;
    for (const marker of this.markers) {
      marker.image.setScale(scale);
      marker.label
        .setScale(scale)
        .setPosition(marker.x + 14 * scale, marker.y - 34 * scale);
    }
  }

  private fitMap([minX, minY, maxX, maxY]: [
    number,
    number,
    number,
    number,
  ]): void {
    const camera = this.cameras.main;
    camera.setZoom(
      Math.min(camera.width / (maxX - minX), camera.height / (maxY - minY)) *
        0.98,
    );
    camera.centerOn((minX + maxX) / 2, (minY + maxY) / 2);
  }
}
