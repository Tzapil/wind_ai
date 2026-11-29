import { describe, expect, it } from 'vitest';
import { nightOpacity } from '../src/render/nightOpacity';

const at = (hour: number, minute = 0) =>
  hour * 25 + Math.round((minute / 60) * 25);

describe('night lighting', () => {
  it('takes one game hour to darken and one to brighten', () => {
    expect(nightOpacity(at(19))).toBe(0);
    expect(nightOpacity(at(20))).toBe(0);
    expect(nightOpacity(at(20, 30))).toBeGreaterThan(0.21);
    expect(nightOpacity(at(20, 30))).toBeLessThan(0.25);
    expect(nightOpacity(at(21))).toBeCloseTo(0.45);
    expect(nightOpacity(at(5))).toBeCloseTo(0.45);
    expect(nightOpacity(at(5, 30))).toBeGreaterThan(0.21);
    expect(nightOpacity(at(5, 30))).toBeLessThan(0.25);
    expect(nightOpacity(at(6))).toBe(0);
  });
});
