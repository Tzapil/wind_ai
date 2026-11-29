import Phaser from 'phaser';
import { windAt } from '@poputnogo-vetra/core';
import type { WindDef, WorldState } from '@poputnogo-vetra/core';
import { nightOpacity } from './nightOpacity';

const PARTICLE_COUNT = 150;
const WIND_SPEED_PX_PER_SECOND = 32;
const STROKE_LENGTH_PX = 13;
const STROKE_MARGIN_PX = 24;
const NIGHT_COLOR = 0x493b32;
const WIND_COLOR = 0xfff4d7;

type Particle = { x: number; y: number; wraps: number };

function scattered(index: number, salt: number): number {
  let value = Math.imul(index + salt, 0x9e3779b1);
  value ^= value >>> 16;
  value = Math.imul(value, 0x85ebca6b);
  value ^= value >>> 13;
  return (value >>> 0) / 0x100000000;
}

/** Renders local wind and game-time lighting in screen coordinates. */
export class WindAndLight {
  private readonly strokes: Phaser.GameObjects.Graphics;
  private readonly shade: Phaser.GameObjects.Rectangle;
  private readonly particles: Particle[] = Array.from(
    { length: PARTICLE_COUNT },
    (_, index) => ({
      x: scattered(index, 17),
      y: scattered(index, 137),
      wraps: 0,
    }),
  );
  private initialized = false;

  constructor(private readonly scene: Phaser.Scene) {
    this.shade = scene.add
      .rectangle(0, 0, 1, 1, NIGHT_COLOR)
      .setOrigin(0)
      .setScrollFactor(0)
      .setDepth(10)
      .setAlpha(0);
    this.strokes = scene.add.graphics().setScrollFactor(0).setDepth(11);
  }

  update(
    camera: Phaser.Cameras.Scene2D.Camera,
    pixelRatio: number,
    deltaMs: number,
    state: WorldState | undefined,
    wind: WindDef,
  ): void {
    // Scroll factor zero removes panning, but Phaser still applies camera zoom.
    const inverseZoom = 1 / camera.zoom;
    const offsetX = (camera.width / 2) * (1 - inverseZoom);
    const offsetY = (camera.height / 2) * (1 - inverseZoom);
    this.shade.setPosition(offsetX, offsetY).setScale(inverseZoom);
    this.strokes.setPosition(offsetX, offsetY).setScale(inverseZoom);
    this.shade.setSize(camera.width, camera.height);
    this.shade.setAlpha(state ? nightOpacity(state.tick) : 0);
    this.strokes.clear();
    if (!state) return;

    const width = camera.width;
    const height = camera.height;
    if (!this.initialized) {
      for (const particle of this.particles) {
        particle.x *= width;
        particle.y *= height;
      }
      this.initialized = true;
    }

    const center = camera.midPoint;
    const fromDeg = windAt(state, { wind }, center.x, center.y);
    const flow = ((fromDeg + 180) * Math.PI) / 180;
    const dx = Math.sin(flow);
    const dy = -Math.cos(flow);
    const length = STROKE_LENGTH_PX * pixelRatio;
    const margin = STROKE_MARGIN_PX * pixelRatio;
    const travel =
      (Math.min(Math.max(deltaMs, 0), 100) / 1000) *
      WIND_SPEED_PX_PER_SECOND *
      pixelRatio;
    this.strokes.lineStyle(1.3 * pixelRatio, WIND_COLOR, 0.66);
    for (const particle of this.particles) {
      particle.x += dx * travel;
      particle.y += dy * travel;
      if (
        particle.x < -margin ||
        particle.x > width + margin ||
        particle.y < -margin ||
        particle.y > height + margin
      ) {
        particle.wraps += 1;
        const fraction =
          (((particle.wraps * 0.38196601125 + particle.y / height) % 1) + 1) %
          1;
        if (Math.abs(dx) >= Math.abs(dy)) {
          particle.x = dx >= 0 ? -margin : width + margin;
          particle.y = fraction * height;
        } else {
          particle.y = dy >= 0 ? -margin : height + margin;
          particle.x = fraction * width;
        }
      }
      this.strokes.lineBetween(
        particle.x - dx * length * 0.5,
        particle.y - dy * length * 0.5,
        particle.x + dx * length * 0.5,
        particle.y + dy * length * 0.5,
      );
    }
  }

  destroy(): void {
    this.strokes.destroy();
    this.shade.destroy();
  }
}
