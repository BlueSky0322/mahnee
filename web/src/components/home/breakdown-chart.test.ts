import { describe, expect, test } from 'vitest';
import type { Part } from './breakdown-chart';
import {
  bigEnough,
  callouts,
  CHART,
  placeCallouts,
  shareTenths,
  shortName,
} from './breakdown-chart';

/** Slices of these cents, largest first, each running round the ring in turn */
function parts(cents: number[]): { parts: Part[]; total: number } {
  const total = cents.reduce((a, b) => a + b, 0);
  let turned = 0;
  return {
    total,
    parts: cents.map((c, i) => {
      const from = turned;
      turned += c / total;
      return { id: `c${i}`, name: `Category ${i}`, cents: c, from, to: turned };
    }),
  };
}

describe('shares to one decimal', () => {
  test('round half up in whole numbers', () => {
    expect(shareTenths(1_186_26, 3_464_77)).toBe('34.2%');
    expect(shareTenths(1, 2)).toBe('50.0%');
    expect(shareTenths(1, 3)).toBe('33.3%');
    expect(shareTenths(2, 3)).toBe('66.7%');
    // 0.05% rounds up, a sliver below it says so
    expect(shareTenths(5, 10_000)).toBe('0.1%');
    expect(shareTenths(4, 10_000)).toBe('under 0.1%');
    expect(shareTenths(0, 0)).toBe('0%');
  });

  test('stay exact at the largest a person can hold', () => {
    expect(shareTenths(2_500_000_000_000_000, 5_000_000_000_000_000)).toBe('50.0%');
  });

  test('a callout is earned at 5% of the whole', () => {
    expect(bigEnough(5, 100)).toBe(true);
    expect(bigEnough(4, 100)).toBe(false);
  });
});

describe('callouts', () => {
  test('each slice of 5% or more has its own; the small ones share one', () => {
    const { parts: list, total } = parts([5_000, 3_000, 1_000, 600, 400]);
    expect(callouts(list, total).map((c) => [c.name, c.share])).toEqual([
      ['Category 0', '50.0%'],
      ['Category 1', '30.0%'],
      ['Category 2', '10.0%'],
      ['Category 3', '6.0%'],
      ['Category 4', '4.0%'],
    ]);
    const { parts: many, total: whole } = parts([9_000, 300, 300, 200, 200]);
    expect(callouts(many, whole).map((c) => [c.name, c.share])).toEqual([
      ['Category 0', '90.0%'],
      ['Other small', '10.0%'],
    ]);
  });

  test('at most seven of their own, the rest together', () => {
    const { parts: list, total } = parts(Array.from({ length: 12 }, () => 100));
    const out = callouts(list, total);
    expect(out).toHaveLength(8);
    expect(out[7]).toMatchObject({ id: 'small', name: 'Other small', share: '41.7%' });
  });

  test('never overlap and stay inside the drawing, however the slices fall', () => {
    const cases = [
      [5_000, 3_000, 1_000, 600, 400],
      // A big first slice puts every other callout on the left
      [5_500, 600, 600, 600, 600, 600, 600, 500, 400, 300],
      Array.from({ length: 12 }, () => 100),
      [9_990, 10],
      [1],
    ];
    for (const cents of cases) {
      const { parts: list, total } = parts(cents);
      const placed = placeCallouts(callouts(list, total));
      for (const side of ['left', 'right'] as const) {
        const ys = placed
          .filter((p) => p.side === side)
          .map((p) => p.y)
          .sort((a, b) => a - b);
        for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(26);
        for (const y of ys) {
          // Two lines of words: the name's top above y, the share's foot below it
          expect(y - 11).toBeGreaterThanOrEqual(0);
          expect(y + 13 + 3).toBeLessThanOrEqual(CHART.height);
        }
      }
      for (const p of placed) {
        // The words start beside the ring, never over it
        if (p.side === 'left') expect(p.x).toBeLessThanOrEqual(CHART.cx - CHART.outer - 20);
        else expect(p.x).toBeGreaterThanOrEqual(CHART.cx + CHART.outer + 20);
      }
    }
  });

  test('long names are cut to fit their column', () => {
    expect(shortName('Online Purchase')).toBe('Online Purc…');
    expect(shortName('Groceries')).toBe('Groceries');
    expect(shortName('Twelve chars')).toBe('Twelve chars');
  });
});
