import Phaser from 'phaser';
import { z } from 'zod';
import { WindDefSchema } from '@poputnogo-vetra/core';
import type { PortId, WindDef } from '@poputnogo-vetra/core';
import { asset } from '../assets/manifest';
import { t } from '../i18n/t';
import type { TranslationKey } from '../i18n/t';
import { MapLand } from './MapLand';
import { WindAndLight } from './WindAndLight';
import {
  appendWake,
  interpolateShip,
  shipInterpolationAlpha,
} from './shipView';
import type { ClientStore } from '../store/ClientStore';
import type { ShipPose } from './shipView';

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
  id: z.string().min(1),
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
const SHIP_SCALE = 0.5;
const SAIL_TINT = 0xffebcf;
const WAKE_COLOR = 0xf4dfad;
const WAKE_POINTS = 60;
const ROUTE_COLOR = 0xffe0a0;
const ROUTE_DASH_PX = 9;
const ROUTE_GAP_PX = 7;
const PORT_HIT_RADIUS_PX = 22;
const CROSS_DURATION_MS = 450;
const NATION_COLORS: Record<string, number> = {
  neutral: 0xe8d7ad, ottoman: 0xc74d3d, italian: 0x69a971,
  french: 0x6488c4, spanish: 0xd6a43c, portuguese: 0x67a781,
};

function project(lon: number, lat: number): { x: number; y: number } {
  const phi = lat * DEG_TO_RAD;
  return {
    x: EARTH_RADIUS_KM * lon * DEG_TO_RAD,
    y: -EARTH_RADIUS_KM * Math.log(Math.tan(Math.PI / 4 + phi / 2)),
  };
}

export class SeaScene extends Phaser.Scene {
  private land: MapLand | undefined;
  private windAndLight: WindAndLight | undefined;
  private windDef: WindDef | undefined;
  private markers: {
    id: PortId;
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
  private shipImage: Phaser.GameObjects.Image | undefined;
  private shipLabel: Phaser.GameObjects.Text | undefined;
  private npcShips = new Map<string, Phaser.GameObjects.Image>();
  private npcFlags: Phaser.GameObjects.Graphics | undefined;
  private npcTooltip: Phaser.GameObjects.Text | undefined;
  private hoveredNpc: string | null = null;
  private anchorImage: Phaser.GameObjects.Image | undefined;
  private wake: Phaser.GameObjects.Graphics | undefined;
  private courseGraphics: Phaser.GameObjects.Graphics | undefined;
  private crossGraphics: Phaser.GameObjects.Graphics | undefined;
  private debugGridGraphics: Phaser.GameObjects.Graphics | undefined;
  private debugPathGraphics: Phaser.GameObjects.Graphics | undefined;
  private rejectedPoint: { x: number; y: number; at: number } | null = null;
  private heldLeft = false;
  private heldRight = false;
  private steering: -1 | 0 | 1 = 0;
  private pendingSails: 0 | 1 | 2 | null = null;
  private wakePoints: Pick<ShipPose, 'x' | 'y'>[] = [];
  private renderedShip: ShipPose | undefined;
  private seenSnapshot: ClientStore['snapshot']['value'] = null;
  private snapshotReceivedAt = 0;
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
    this.windDef = WindDefSchema.parse(this.cache.json.get('map.wind'));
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
    for (const [name, points] of Object.entries(straits)) {
      if (points.length < 2) continue;
      channels.lineStyle(name === 'dardanelles' ? 12 : 6, WATER, 1);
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
        .text(x, y, t(`ports.${port.id}.name` as TranslationKey), {
          fontFamily: 'PT Serif',
          fontSize: '18px',
          color: '#382e25',
          stroke: '#efe0b7',
          strokeThickness: 4,
        })
        .setDepth(4);
      this.markers.push({ id: port.id, image, label, x, y });
    }

    this.courseGraphics = this.add.graphics().setDepth(4.5);
    this.debugGridGraphics = this.add.graphics().setDepth(3.5);
    this.debugPathGraphics = this.add.graphics().setDepth(5.5);
    this.crossGraphics = this.add.graphics().setDepth(8);
    const shipAsset = asset('ship.tartana.top');
    const anchorAsset = asset('ui.anchor.icon');
    this.wake = this.add.graphics().setDepth(5);
    this.npcFlags = this.add.graphics().setDepth(7);
    this.npcTooltip = this.add.text(0, 0, '', {
      fontFamily: 'PT Serif', fontSize: '16px', color: '#f8edd5',
      backgroundColor: '#382e25', padding: { x: 6, y: 4 },
    }).setDepth(9).setVisible(false);
    this.shipImage = this.add
      .image(this.fallbackShip.x, this.fallbackShip.y, shipAsset.key, 0)
      .setOrigin(...shipAsset.anchor)
      .setTint(SAIL_TINT)
      .setDepth(6);
    this.shipLabel = this.add.text(this.fallbackShip.x, this.fallbackShip.y, '', {
      fontFamily: 'PT Serif', fontSize: '16px', color: '#f8edd5',
      stroke: '#382e25', strokeThickness: 3,
    }).setOrigin(0.5, 1).setDepth(8);
    this.anchorImage = this.add
      .image(this.fallbackShip.x, this.fallbackShip.y, anchorAsset.key)
      .setOrigin(...anchorAsset.anchor)
      .setDepth(7)
      .setVisible(false);
    this.windAndLight = new WindAndLight(this);

    this.pixelRatio =
      this.game.canvas.width / this.game.canvas.clientWidth || 1;
    const resize = () => this.resizeCamera();
    resize();
    this.scale.on(Phaser.Scale.Events.RESIZE, resize);

    this.input.on('pointerdown', this.onPointerDown, this);
    this.input.on('pointermove', this.onPointerMove, this);
    this.input.on('pointerup', this.onPointerUp, this);
    this.input.on('pointerupoutside', this.onPointerUpOutside, this);
    this.input.on('wheel', this.onWheel, this);
    this.input.keyboard?.on('keydown-SPACE', this.returnToShip, this);
    this.input.keyboard?.on('keydown', this.onKeyDown, this);
    this.input.keyboard?.on('keyup', this.onKeyUp, this);
    window.addEventListener('blur', this.onWindowBlur);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, resize);
      this.input.off('pointerdown', this.onPointerDown, this);
      this.input.off('pointermove', this.onPointerMove, this);
      this.input.off('pointerup', this.onPointerUp, this);
      this.input.off('pointerupoutside', this.onPointerUpOutside, this);
      this.input.off('wheel', this.onWheel, this);
      this.input.keyboard?.off('keydown-SPACE', this.returnToShip, this);
      this.input.keyboard?.off('keydown', this.onKeyDown, this);
      this.input.keyboard?.off('keyup', this.onKeyUp, this);
      window.removeEventListener('blur', this.onWindowBlur);
      this.releaseRudder();
      this.land?.destroy();
      this.land = undefined;
      this.windAndLight?.destroy();
      this.windAndLight = undefined;
      this.windDef = undefined;
      this.markers = [];
      this.wakePoints = [];
      this.renderedShip = undefined;
      for (const image of this.npcShips.values()) image.destroy();
      this.npcShips.clear();
      this.hoveredNpc = null;
      this.seenSnapshot = null;
      this.rejectedPoint = null;
    });
  }

  update(_time: number, delta: number): void {
    const camera = this.cameras.main;
    this.updateShip();
    this.updateNpcShips();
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
    this.shipImage?.setScale(scale * SHIP_SCALE);
    for (const image of this.npcShips.values()) image.setScale(scale * SHIP_SCALE);
    this.anchorImage?.setScale(scale * SHIP_SCALE);
    this.drawWake(scale);
    this.drawCourse(scale);
    this.drawDebugGrid();
    this.drawDebugPath(scale);
    this.drawRejectedPoint(scale);
    if (this.windDef) {
      this.windAndLight?.update(
        camera,
        this.pixelRatio,
        this.store.paused.value ? 0 : delta,
        this.store.snapshot.value?.state,
        this.windDef,
      );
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
    return (
      this.renderedShip ??
      this.store.snapshot.value?.state.player.ship ??
      this.fallbackShip
    );
  }

  private updateShip(): void {
    const current = this.store.snapshot.value;
    if (!current) {
      this.seenSnapshot = null;
      this.renderedShip = undefined;
      this.wakePoints = [];
      this.shipImage?.setVisible(false);
      this.shipLabel?.setVisible(false);
      this.anchorImage?.setVisible(false);
      return;
    }
    const previous = this.store.prevSnapshot.value;
    if (current !== this.seenSnapshot) {
      this.snapshotReceivedAt = performance.now();
      if (!previous || previous.tick >= current.tick) this.wakePoints = [];
      else if (previous.state.player.location.kind === 'sea') {
        this.wakePoints = appendWake(
          this.wakePoints,
          previous.state.player.ship,
          WAKE_POINTS,
        );
      }
      this.seenSnapshot = current;
      if (this.pendingSails === current.state.player.ship.sails)
        this.pendingSails = null;
      if (current.events.some((event) => event.type === 'CourseUnreachable'))
        this.store.showNotice(t('ui.navigation.unreachable'));
    }
    const ship = current.state.player.ship;
    const canInterpolate =
      previous &&
      previous.tick < current.tick &&
      current.state.player.location.kind === 'sea' &&
      previous.state.player.location.kind === 'sea';
    const alpha = shipInterpolationAlpha(
      performance.now() - this.snapshotReceivedAt,
      this.store.timeScale.value,
    );
    const pose = canInterpolate
      ? interpolateShip(previous.state.player.ship, ship, alpha)
      : ship;
    this.renderedShip = pose;
    this.shipImage
      ?.setVisible(true)
      .setPosition(pose.x, pose.y)
      .setRotation(Phaser.Math.DegToRad(pose.heading))
      .setFrame(ship.sails);
    const actor = current.state.captains[current.state.playerCaptainId];
    const namedShip = actor?.shipId ? current.state.ships[actor.shipId] : undefined;
    this.shipLabel?.setVisible(true).setText(namedShip?.name ||
      t(`ui.shipyard.type.${ship.typeId}` as TranslationKey)).setPosition(pose.x, pose.y - 20);
    const scale = (this.pixelRatio / this.cameras.main.zoom) * SHIP_SCALE;
    this.anchorImage
      ?.setVisible(ship.anchored)
      .setPosition(pose.x + 42 * scale, pose.y - 28 * scale);
  }

  private updateNpcShips(): void {
    const current = this.store.snapshot.value;
    const flags = this.npcFlags;
    const tooltip = this.npcTooltip;
    if (!flags || !tooltip) return;
    flags.clear();
    const visible = new Set<string>();
    const scale = this.pixelRatio / this.cameras.main.zoom;
    const alpha = shipInterpolationAlpha(
      performance.now() - this.snapshotReceivedAt, this.store.timeScale.value,
    );
    if (current) for (const agent of Object.values(current.state.agents)) {
      const captain = current.state.captains[agent.captainId];
      const ship = current.state.ships[agent.shipId];
      if (agent.lod !== 'near' || captain?.location.kind !== 'sea' || !ship) continue;
      visible.add(agent.id);
      let image = this.npcShips.get(agent.id);
      if (!image) {
        const sprite = asset('ship.tartana.top');
        image = this.add.image(ship.x, ship.y, sprite.key, ship.sails)
          .setOrigin(...sprite.anchor).setDepth(6).setInteractive();
        image.on('pointerover', () => { this.hoveredNpc = agent.id; });
        image.on('pointerout', () => {
          if (this.hoveredNpc === agent.id) this.hoveredNpc = null;
        });
        this.npcShips.set(agent.id, image);
      }
      const previous = this.store.prevSnapshot.value?.state.ships[agent.shipId];
      const pose = previous && this.store.prevSnapshot.value!.tick < current.tick
        ? interpolateShip(previous, ship, alpha) : ship;
      const color = NATION_COLORS[captain.nationId] ?? NATION_COLORS.neutral!;
      image.setPosition(pose.x, pose.y)
        .setRotation(Phaser.Math.DegToRad(pose.heading))
        .setFrame(ship.sails).setTint(color);
      flags.lineStyle(2 * scale, INK, 1);
      flags.lineBetween(pose.x + 12 * scale, pose.y - 9 * scale,
        pose.x + 12 * scale, pose.y - 28 * scale);
      flags.fillStyle(color, 1);
      flags.fillTriangle(pose.x + 12 * scale, pose.y - 28 * scale,
        pose.x + 28 * scale, pose.y - 23 * scale,
        pose.x + 12 * scale, pose.y - 18 * scale);
      if (this.hoveredNpc === agent.id) tooltip.setVisible(true)
        .setText(t('ui.npc.tooltip', {
          name: captain.name,
          role: t('ui.npc.role.trader'),
          nation: t(`ui.npc.nation.${captain.nationId}` as TranslationKey),
        }))
        .setPosition(pose.x + 24 * scale, pose.y - 52 * scale)
        .setScale(scale);
    }
    for (const [id, image] of this.npcShips) {
      if (visible.has(id)) continue;
      image.destroy();
      this.npcShips.delete(id);
    }
    if (!this.hoveredNpc || !visible.has(this.hoveredNpc)) tooltip.setVisible(false);
  }

  private drawWake(scale: number): void {
    const wake = this.wake;
    if (!wake) return;
    wake.clear();
    const current = this.store.snapshot.value;
    if (
      !current ||
      current.state.player.location.kind !== 'sea' ||
      !this.renderedShip
    )
      return;
    const points = appendWake(
      this.wakePoints,
      this.renderedShip,
      WAKE_POINTS + 1,
    );
    for (let index = 1; index < points.length; index += 1) {
      const from = points[index - 1]!;
      const to = points[index]!;
      wake.lineStyle(2 * scale, WAKE_COLOR, (index / points.length) * 0.7);
      wake.lineBetween(from.x, from.y, to.x, to.y);
    }
  }

  private drawCourse(scale: number): void {
    const graphics = this.courseGraphics;
    if (!graphics) return;
    graphics.clear();
    const ship = this.store.snapshot.value?.state.player.ship;
    if (!ship?.route.length) return;
    const points = [this.shipPosition(), ...ship.route];
    graphics.lineStyle(2 * scale, ROUTE_COLOR, 0.9);
    const dash = ROUTE_DASH_PX * scale;
    const stride = (ROUTE_DASH_PX + ROUTE_GAP_PX) * scale;
    for (let index = 1; index < points.length; index += 1) {
      const from = points[index - 1]!;
      const to = points[index]!;
      const distance = Math.hypot(to.x - from.x, to.y - from.y);
      if (distance === 0) continue;
      for (let offset = 0; offset < distance; offset += stride) {
        const end = Math.min(offset + dash, distance);
        graphics.lineBetween(
          from.x + ((to.x - from.x) * offset) / distance,
          from.y + ((to.y - from.y) * offset) / distance,
          from.x + ((to.x - from.x) * end) / distance,
          from.y + ((to.y - from.y) * end) / distance,
        );
      }
    }
    const destination = points.at(-1)!;
    graphics.strokeCircle(destination.x, destination.y, 7 * scale);
    graphics.lineBetween(
      destination.x - 3 * scale,
      destination.y,
      destination.x + 3 * scale,
      destination.y,
    );
    graphics.lineBetween(
      destination.x,
      destination.y - 3 * scale,
      destination.x,
      destination.y + 3 * scale,
    );
  }

  private drawDebugGrid(): void {
    const graphics = this.debugGridGraphics;
    if (!graphics) return;
    graphics.clear();
    const info = this.store.debugInfo.value;
    const grid = info?.navgrid ? info.grid : undefined;
    if (!grid) return;
    const view = this.cameras.main.worldView;
    const firstCol = Math.max(
      0,
      Math.floor((view.x - grid.originX) / grid.cellKm),
    );
    const lastCol = Math.min(
      grid.width - 1,
      Math.ceil((view.right - grid.originX) / grid.cellKm),
    );
    const firstRow = Math.max(
      0,
      Math.floor((view.y - grid.originY) / grid.cellKm),
    );
    const lastRow = Math.min(
      grid.height - 1,
      Math.ceil((view.bottom - grid.originY) / grid.cellKm),
    );
    const stride = Math.max(
      1,
      Math.ceil((lastCol - firstCol) / 80),
      Math.ceil((lastRow - firstRow) / 50),
    );
    for (let row = firstRow; row <= lastRow; row += stride) {
      for (let col = firstCol; col <= lastCol; col += stride) {
        const index = row * grid.width + col;
        const water = ((grid.bits[index >> 3] ?? 0) & (1 << (index & 7))) !== 0;
        graphics.fillStyle(water ? 0x287bcc : 0xd84d42, 0.24);
        graphics.fillRect(
          grid.originX + col * grid.cellKm,
          grid.originY + row * grid.cellKm,
          grid.cellKm * stride,
          grid.cellKm * stride,
        );
      }
    }
  }

  private drawDebugPath(scale: number): void {
    const graphics = this.debugPathGraphics;
    if (!graphics) return;
    graphics.clear();
    if (!this.store.debugInfo.value?.paths) return;
    const ship = this.store.snapshot.value?.state.player.ship;
    if (!ship?.route.length) return;
    graphics.lineStyle(1 * scale, 0xff4a31, 0.8);
    const points = [this.shipPosition(), ...ship.route];
    for (let index = 1; index < points.length; index += 1)
      graphics.lineBetween(
        points[index - 1]!.x,
        points[index - 1]!.y,
        points[index]!.x,
        points[index]!.y,
      );
    for (const point of points)
      graphics.strokeCircle(point.x, point.y, 4 * scale);
  }

  private drawRejectedPoint(scale: number): void {
    const graphics = this.crossGraphics;
    if (!graphics) return;
    graphics.clear();
    const point = this.rejectedPoint;
    if (!point) return;
    const progress = (performance.now() - point.at) / CROSS_DURATION_MS;
    if (progress >= 1) {
      this.rejectedPoint = null;
      return;
    }
    const radius = (5 + progress * 7) * scale;
    graphics.lineStyle(2 * scale, INK, 1 - progress);
    graphics.lineBetween(
      point.x - radius,
      point.y - radius,
      point.x + radius,
      point.y + radius,
    );
    graphics.lineBetween(
      point.x - radius,
      point.y + radius,
      point.x + radius,
      point.y - radius,
    );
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
    const drag = this.drag;
    if (drag?.id !== pointer.id) return;
    this.drag = null;
    if (!drag.moved) this.setCourseAt(pointer);
  }

  private onPointerUpOutside(): void {
    this.drag = null;
  }

  private setCourseAt(pointer: Phaser.Input.Pointer): void {
    const snapshot = this.store.snapshot.value;
    if (!snapshot) return;
    const point = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const marker = this.markers.find(
      (item) =>
        Math.hypot(point.x - item.x, point.y - item.y) *
          this.cameras.main.zoom <=
        PORT_HIT_RADIUS_PX * this.pixelRatio,
    );
    if (!marker && this.land?.containsPoint(point.x, point.y)) {
      this.rejectedPoint = { x: point.x, y: point.y, at: performance.now() };
      if (snapshot.state.player.location.kind === 'sea')
        this.store.dispatch({
          type: 'SetCourseToPoint',
          x: point.x,
          y: point.y,
        });
      return;
    }
    if (snapshot.state.player.location.kind === 'port')
      this.store.dispatch({ type: 'LeavePort' });
    else if (snapshot.state.player.ship.anchored)
      this.store.dispatch({ type: 'ToggleAnchor' });
    if (marker)
      this.store.dispatch({ type: 'SetCourseToPort', portId: marker.id });
    else
      this.store.dispatch({ type: 'SetCourseToPoint', x: point.x, y: point.y });
    this.store.dispatch({ type: 'SetSails', level: 2 });
    this.pendingSails = 2;
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (this.store.menuActive.value) return;
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
    )
      return;
    const snapshot = this.store.snapshot.value;
    if (!snapshot || snapshot.state.player.location.kind !== 'sea') return;
    if (event.repeat) return;
    switch (event.code) {
      case 'KeyW':
      case 'KeyS': {
        const sails = this.pendingSails ?? snapshot.state.player.ship.sails;
        const level = Math.max(
          0,
          Math.min(2, sails + (event.code === 'KeyW' ? 1 : -1)),
        ) as 0 | 1 | 2;
        if (level !== sails) {
          this.pendingSails = level;
          this.store.dispatch({ type: 'SetSails', level });
        }
        break;
      }
      case 'KeyA':
        this.heldLeft = true;
        this.updateRudder();
        break;
      case 'KeyD':
        this.heldRight = true;
        this.updateRudder();
        break;
      case 'KeyX':
        this.store.dispatch({ type: 'ToggleAnchor' });
        break;
      case 'Escape':
        this.store.dispatch({ type: 'ClearCourse' });
        break;
    }
  }

  private onKeyUp(event: KeyboardEvent): void {
    if (event.code === 'KeyA') this.heldLeft = false;
    else if (event.code === 'KeyD') this.heldRight = false;
    else return;
    this.updateRudder();
  }

  private updateRudder(): void {
    const direction =
      this.heldLeft === this.heldRight ? 0 : this.heldLeft ? -1 : 1;
    if (direction === this.steering) return;
    this.steering = direction;
    if (this.store.snapshot.value?.state.player.location.kind === 'sea')
      this.store.dispatch({ type: 'Steer', dir: direction });
  }

  private releaseRudder(): void {
    this.heldLeft = false;
    this.heldRight = false;
    this.updateRudder();
  }

  private readonly onWindowBlur = (): void => this.releaseRudder();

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
