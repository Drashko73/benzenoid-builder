import { describe, expect, it } from 'vitest';
import type { VectorField } from '../src/core';
import { ARROW_COLORS, COLOR_STEPS, arrowPaths, nearestPoint } from '../src/ui/preview/arrows';

/** Field from [x, y, vx, vy] rows. */
function fieldOf(rows: number[][]): VectorField {
  const column = (i: number) => Float64Array.from(rows, (row) => row[i]);
  return {
    x: column(0),
    y: column(1),
    vx: column(2),
    vy: column(3),
    max: Math.max(...rows.map((row) => Math.hypot(row[2], row[3]))),
  };
}

/** Start and tip of the first arrow in a path: "M x y L x y ...". */
function shaft(path: string): number[] {
  return path
    .match(/-?[\d.]+/g)!
    .slice(0, 4)
    .map(Number);
}

const arrowCount = (paths: string[]) =>
  // Each arrow is a shaft and a head: two subpaths.
  paths.join('').split('M').length / 2 - 0.5;

describe('arrowPaths', () => {
  // Starting the arrow at its point instead shifts the whole picture downstream,
  // which makes a current circling the molecule look twisted off its bonds.
  it('centres the arrow on its grid point, along the vector', () => {
    const paths = arrowPaths(fieldOf([[1, 2, 0, 5]]), 1);
    expect(paths).toHaveLength(COLOR_STEPS);
    expect(shaft(paths[COLOR_STEPS - 1])).toEqual([1, 1.5, 1, 2.5]);
  });

  it('scales length and colour with strength', () => {
    const paths = arrowPaths(
      fieldOf([
        [0, 0, 4, 0],
        [0, 0, -2, 0],
      ]),
      1,
    );
    expect(shaft(paths[31])).toEqual([-0.5, 0, 0.5, 0]);
    expect(shaft(paths[16])).toEqual([0.25, 0, -0.25, 0]);
  });

  it('skips arrows below 5% of the maximum', () => {
    const rows = [1, 0.05, 0.049].map((v, i) => [i, 0, v, 0]);
    expect(arrowCount(arrowPaths(fieldOf(rows), 1))).toBe(2);
  });

  it('keeps a large grid to 32 paths', () => {
    const n = 273;
    const rows = Array.from({ length: n * n }, (_, i) => [
      i % n,
      Math.floor(i / n),
      i / (n * n),
      0,
    ]);
    const field = { ...fieldOf(rows.slice(-1)), ...columns(rows) };
    expect(arrowPaths(field, 1)).toHaveLength(32);
    expect(arrowCount(arrowPaths(field, 1))).toBeGreaterThan(70_000);
  });
});

/** Spreading 74 000 rows into Math.max would overflow the stack, so build the columns alone. */
function columns(rows: number[][]) {
  const column = (i: number) => Float64Array.from(rows, (row) => row[i]);
  return { x: column(0), y: column(1), vx: column(2), vy: column(3) };
}

describe('nearestPoint', () => {
  const field = fieldOf([
    [0, 0, 1, 0],
    [1, 0, 1, 0],
  ]);

  it('finds the closest grid point', () => {
    expect(nearestPoint(field, 0.8, 0.1, 0.3)).toBe(1);
    expect(nearestPoint(field, 0.1, 0.1, 0.3)).toBe(0);
  });

  it('returns null when nothing is close enough', () => {
    expect(nearestPoint(field, 5, 5, 0.3)).toBeNull();
  });
});

it('has a distinct colour for every step', () => {
  expect(new Set(ARROW_COLORS).size).toBe(32);
});
