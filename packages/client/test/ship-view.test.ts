import { describe, expect, it } from 'vitest';
import {
  appendWake,
  interpolateShip,
  shipInterpolationAlpha,
} from '../src/render/shipView';

describe('ship view', () => {
  it('interpolates position at ×1, ×2 and ×4 and clamps delayed frames', () => {
    const previous = { x: 0, y: 10, heading: 350 };
    const current = { x: 20, y: 30, heading: 10 };
    for (const scale of [1, 2, 4] as const) {
      const alpha = shipInterpolationAlpha(50 / scale, scale);
      expect(interpolateShip(previous, current, alpha)).toEqual({
        x: 10,
        y: 20,
        heading: 0,
      });
    }
    expect(shipInterpolationAlpha(100, 1)).toBe(1);
    expect(shipInterpolationAlpha(100, 4)).toBe(1);
    expect(shipInterpolationAlpha(-10, 2)).toBe(0);
    expect(interpolateShip(previous, current, -1)).toEqual(previous);
    expect(interpolateShip(previous, current, 2)).toEqual(current);
  });

  it('uses the shorter turn in both directions', () => {
    expect(
      interpolateShip(
        { x: 0, y: 0, heading: 10 },
        { x: 0, y: 0, heading: 350 },
        0.5,
      ).heading,
    ).toBe(0);
    expect(
      interpolateShip(
        { x: 0, y: 0, heading: 350 },
        { x: 0, y: 0, heading: 10 },
        0.5,
      ).heading,
    ).toBe(0);
  });

  it('keeps only the last 60 distinct wake positions', () => {
    let points: { x: number; y: number }[] = [];
    for (let x = 0; x < 70; x += 1) points = appendWake(points, { x, y: 0 });
    points = appendWake(points, { x: 69, y: 0 });
    expect(points).toHaveLength(60);
    expect(points[0]).toEqual({ x: 10, y: 0 });
    expect(points.at(-1)).toEqual({ x: 69, y: 0 });
  });
});
