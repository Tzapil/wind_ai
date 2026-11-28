import Phaser from 'phaser';
import { z } from 'zod';
import { asset } from '../assets/manifest';
import { t } from '../i18n/t';
import { MapLand } from './MapLand';
import type { ClientStore } from '../store/ClientStore';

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
const MAX_PIXELS_PER_KM = 4;
const ZOOM_SENSITIVITY = 0.0015;
const ZOOM_SETTLE_MS = 120;
const DRAG_THRESHOLD_PX = 6;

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
  private bounds: [number, number, number, number] = [0, 0, 0, 0];
  private minZoom = 1;
  private cameraReady = false;
  private targetZoom = 1;
  private following = true;
  private fallbackShip = { x: 0, y: 0 };
  private drag: { id: number; x: number; y: number; moved: boolean } | null =
    null;
  private zoomAnchor: {
    x: number;
    y: number;
    worldX: number;
    worldY: number;
  } | null = null;

  constructor(private readonly store: ClientStore) {
    super('SeaScene');
  }

  create(): void {
    const coast = coastSchema.parse(this.cache.json.get('map.coast'));
    const ports = z.array(portSchema).parse(this.cache.json.get('map.ports'));
    const straits = straitsSchema.parse(this.cache.json.get('map.straits'));
    const [minX, minY, maxX, maxY] = coast.bbox;
    const width = maxX - minX;
    const height = maxY - minY;
    this.bounds = coast.bbox;
    const startingPort = ports.find((port) => port.id === 'athens') ?? ports[0];
    if (startingPort)
      this.fallbackShip = project(startingPort.lon, startingPort.lat);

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
    const resize = () => this.resizeCamera();
    resize();
    this.scale.on(Phaser.Scale.Events.RESIZE, resize);

    this.input.on('pointerdown', this.onPointerDown, this);
    this.input.on('pointermove', this.onPointerMove, this);
    this.input.on('pointerup', this.onPointerUp, this);
    this.input.on('wheel', this.onWheel, this);
    this.input.keyboard?.on('keydown-SPACE', this.returnToShip, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, resize);
      this.input.off('pointerdown', this.onPointerDown, this);
      this.input.off('pointermove', this.onPointerMove, this);
      this.input.off('pointerup', this.onPointerUp, this);
      this.input.off('wheel', this.onWheel, this);
      this.input.keyboard?.off('keydown-SPACE', this.returnToShip, this);
      this.land?.destroy();
      this.land = undefined;
      this.markers = [];
    });
  }

  update(_time: number, delta: number): void {
    const camera = this.cameras.main;
    this.pixelRatio =
      this.game.canvas.width / this.game.canvas.clientWidth || 1;
    if (Math.abs(camera.zoom - this.targetZoom) > 0.0001) {
      const anchor = this.zoomAnchor;
      const progress = 1 - Math.exp(-delta / ZOOM_SETTLE_MS);
      const nextZoom = Phaser.Math.Linear(
        camera.zoom,
        this.targetZoom,
        progress,
      );
      camera.setZoom(
        Math.abs(nextZoom - this.targetZoom) < 0.001
          ? this.targetZoom
          : nextZoom,
      );
      if (anchor) {
        camera.setScroll(
          anchor.worldX -
            camera.width / 2 -
            (anchor.x - camera.width / 2) / camera.zoom,
          anchor.worldY -
            camera.height / 2 -
            (anchor.y - camera.height / 2) / camera.zoom,
        );
      }
    }
    if (this.following) {
      const ship = this.shipPosition();
      camera.centerOn(ship.x, ship.y);
    }
    this.clampCamera();
    this.land?.update(camera, this.pixelRatio);
    const scale = this.pixelRatio / camera.zoom;
    for (const marker of this.markers) {
      marker.image.setScale(scale);
      marker.label
        .setScale(scale)
        .setPosition(marker.x + 14 * scale, marker.y - 34 * scale);
    }
  }

  /** Centers the camera on the latest ship position and resumes following it. */
  returnToShip(): void {
    this.following = true;
    this.drag = null;
    this.zoomAnchor = null;
    const ship = this.shipPosition();
    this.cameras.main.centerOn(ship.x, ship.y);
    this.clampCamera();
  }

  private shipPosition(): { x: number; y: number } {
    return this.store.snapshot.value?.state.player.ship ?? this.fallbackShip;
  }

  private resizeCamera(): void {
    const camera = this.cameras.main;
    const [minX, minY, maxX, maxY] = this.bounds;
    this.minZoom = Math.min(
      camera.width / (maxX - minX),
      camera.height / (maxY - minY),
    );
    const maxZoom = Math.max(this.minZoom, MAX_PIXELS_PER_KM);
    this.targetZoom = Phaser.Math.Clamp(
      this.cameraReady ? this.targetZoom : this.minZoom,
      this.minZoom,
      maxZoom,
    );
    camera.setZoom(Phaser.Math.Clamp(camera.zoom, this.minZoom, maxZoom));
    this.cameraReady = true;
    if (this.following) this.returnToShip();
    else this.clampCamera();
  }

  private clampCamera(): void {
    const camera = this.cameras.main;
    const [minX, minY, maxX, maxY] = this.bounds;
    const halfWidth = camera.width / 2;
    const halfHeight = camera.height / 2;
    const halfWorldWidth = halfWidth / camera.zoom;
    const halfWorldHeight = halfHeight / camera.zoom;
    const centerX =
      halfWorldWidth * 2 >= maxX - minX
        ? (minX + maxX) / 2
        : Phaser.Math.Clamp(
            camera.scrollX + halfWidth,
            minX + halfWorldWidth,
            maxX - halfWorldWidth,
          );
    const centerY =
      halfWorldHeight * 2 >= maxY - minY
        ? (minY + maxY) / 2
        : Phaser.Math.Clamp(
            camera.scrollY + halfHeight,
            minY + halfWorldHeight,
            maxY - halfWorldHeight,
          );
    camera.setScroll(centerX - halfWidth, centerY - halfHeight);
  }

  private onPointerDown(pointer: Phaser.Input.Pointer): void {
    this.drag = { id: pointer.id, x: pointer.x, y: pointer.y, moved: false };
  }

  private onPointerMove(pointer: Phaser.Input.Pointer): void {
    const drag = this.drag;
    if (!drag || drag.id !== pointer.id || !pointer.isDown) return;
    const dx = pointer.x - drag.x;
    const dy = pointer.y - drag.y;
    if (
      !drag.moved &&
      Math.hypot(pointer.x - pointer.downX, pointer.y - pointer.downY) >
        DRAG_THRESHOLD_PX * this.pixelRatio
    ) {
      drag.moved = true;
      this.following = false;
      this.zoomAnchor = null;
    }
    if (drag.moved) {
      const camera = this.cameras.main;
      camera.setScroll(
        camera.scrollX - dx / camera.zoom,
        camera.scrollY - dy / camera.zoom,
      );
      this.clampCamera();
    }
    drag.x = pointer.x;
    drag.y = pointer.y;
  }

  private onPointerUp(pointer: Phaser.Input.Pointer): void {
    if (this.drag?.id === pointer.id) this.drag = null;
  }

  private onWheel(
    pointer: Phaser.Input.Pointer,
    _objects: Phaser.GameObjects.GameObject[],
    _deltaX: number,
    deltaY: number,
  ): void {
    this.following = false;
    const maxZoom = Math.max(this.minZoom, MAX_PIXELS_PER_KM);
    this.targetZoom = Phaser.Math.Clamp(
      this.targetZoom * Math.exp(-deltaY * ZOOM_SENSITIVITY),
      this.minZoom,
      maxZoom,
    );
    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    this.zoomAnchor = {
      x: pointer.x,
      y: pointer.y,
      worldX: world.x,
      worldY: world.y,
    };
  }
}
