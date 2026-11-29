import Phaser from 'phaser';

export type Coast = {
  bbox: [number, number, number, number];
  lods: [{ polygons: number[][] }, { polygons: number[][] }];
};

type Ring = { points: number[]; bounds: [number, number, number, number] };
type Detail = { lod: 0 | 1; pixelsPerKm: number; tileKm: number };

const TILE_PIXELS = 512;
const TILE_GUTTER = 1;
const LAND = '#d8c395';
const SHORE = '#8b7958';

function ringsOf(polygons: number[][]): Ring[] {
  return polygons.map((points) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < points.length; i += 2) {
      minX = Math.min(minX, points[i]!);
      minY = Math.min(minY, points[i + 1]!);
      maxX = Math.max(maxX, points[i]!);
      maxY = Math.max(maxY, points[i + 1]!);
    }
    return { points, bounds: [minX, minY, maxX, maxY] };
  });
}

function detailFor(cssPixelsPerKm: number): Detail {
  if (cssPixelsPerKm < 1) return { lod: 1, pixelsPerKm: 0.5, tileKm: 1024 };
  if (cssPixelsPerKm < 2) return { lod: 0, pixelsPerKm: 2, tileKm: 256 };
  return { lod: 0, pixelsPerKm: 4, tileKm: 128 };
}

/** Keeps visible coast tiles at the resolution needed by the camera. */
export class MapLand {
  private readonly rings: [Ring[], Ring[]];
  private readonly visible = new Map<string, Phaser.GameObjects.Image>();
  private lastView = '';

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly coast: Coast,
  ) {
    this.rings = [
      ringsOf(coast.lods[0].polygons),
      ringsOf(coast.lods[1].polygons),
    ];
  }

  /** Tests a projected point against the same even-odd coast fill used for tiles. */
  containsPoint(x: number, y: number): boolean {
    let inside = false;
    for (const ring of this.rings[0]) {
      const [left, top, right, bottom] = ring.bounds;
      if (x < left || x > right || y < top || y > bottom) continue;
      const points = ring.points;
      let crosses = false;
      for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
        const ax = points[i]!;
        const ay = points[i + 1]!;
        const bx = points[j]!;
        const by = points[j + 1]!;
        if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
          crosses = !crosses;
      }
      if (crosses) inside = !inside;
    }
    return inside;
  }

  update(camera: Phaser.Cameras.Scene2D.Camera, pixelRatio: number): void {
    const detail = detailFor(camera.zoom / pixelRatio);
    const [minX, minY, maxX, maxY] = this.coast.bbox;
    const view = camera.worldView;
    const firstX = Math.max(0, Math.floor((view.x - minX) / detail.tileKm));
    const firstY = Math.max(0, Math.floor((view.y - minY) / detail.tileKm));
    const lastX = Math.min(
      Math.ceil((maxX - minX) / detail.tileKm) - 1,
      Math.floor((view.right - minX) / detail.tileKm),
    );
    const lastY = Math.min(
      Math.ceil((maxY - minY) / detail.tileKm) - 1,
      Math.floor((view.bottom - minY) / detail.tileKm),
    );
    const viewKey = `${detail.lod}:${detail.pixelsPerKm}:${firstX}:${firstY}:${lastX}:${lastY}`;
    if (viewKey === this.lastView) return;
    this.lastView = viewKey;

    const needed = new Set<string>();
    for (let y = firstY; y <= lastY; y++) {
      for (let x = firstX; x <= lastX; x++) {
        const key = `coast.${detail.lod}.${detail.pixelsPerKm}.${x}.${y}`;
        needed.add(key);
        if (this.visible.has(key)) continue;
        const tileX = minX + x * detail.tileKm;
        const tileY = minY + y * detail.tileKm;
        const canvas = this.drawTile(tileX, tileY, detail);
        this.scene.textures.addCanvas(key, canvas);
        const gutterKm = TILE_GUTTER / detail.pixelsPerKm;
        const image = this.scene.add
          .image(tileX - gutterKm, tileY - gutterKm, key)
          .setOrigin(0)
          .setDisplaySize(
            detail.tileKm + 2 * gutterKm,
            detail.tileKm + 2 * gutterKm,
          )
          .setDepth(1);
        this.visible.set(key, image);
      }
    }
    for (const [key, image] of this.visible) {
      if (needed.has(key)) continue;
      image.destroy();
      this.scene.textures.remove(key);
      this.visible.delete(key);
    }
  }

  destroy(): void {
    for (const [key, image] of this.visible) {
      image.destroy();
      this.scene.textures.remove(key);
    }
    this.visible.clear();
  }

  private drawTile(
    tileX: number,
    tileY: number,
    detail: Detail,
  ): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = TILE_PIXELS + 2 * TILE_GUTTER;
    canvas.height = TILE_PIXELS + 2 * TILE_GUTTER;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context is unavailable');
    const tileLeft = tileX - TILE_GUTTER / detail.pixelsPerKm;
    const tileTop = tileY - TILE_GUTTER / detail.pixelsPerKm;
    const tileRight = tileX + detail.tileKm + TILE_GUTTER / detail.pixelsPerKm;
    const tileBottom = tileY + detail.tileKm + TILE_GUTTER / detail.pixelsPerKm;
    context.beginPath();
    for (const { points, bounds } of this.rings[detail.lod]) {
      if (
        bounds[2] < tileLeft ||
        bounds[0] > tileRight ||
        bounds[3] < tileTop ||
        bounds[1] > tileBottom
      )
        continue;
      context.moveTo(
        (points[0]! - tileX) * detail.pixelsPerKm + TILE_GUTTER,
        (points[1]! - tileY) * detail.pixelsPerKm + TILE_GUTTER,
      );
      for (let i = 2; i < points.length; i += 2) {
        context.lineTo(
          (points[i]! - tileX) * detail.pixelsPerKm + TILE_GUTTER,
          (points[i + 1]! - tileY) * detail.pixelsPerKm + TILE_GUTTER,
        );
      }
      context.closePath();
    }
    context.fillStyle = LAND;
    context.fill('evenodd');
    context.strokeStyle = SHORE;
    context.lineWidth = 1;
    context.stroke();
    return canvas;
  }
}
