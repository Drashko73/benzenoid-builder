/** Turns a vector field into coloured SVG arrows, in Å with y up. */
import type { VectorField } from '../../core';

export const COLOR_STEPS = 32;
/** Arrows weaker than this fraction of the maximum are clutter and are not drawn. */
export const MIN_FRACTION = 0.05;

/** Dark blue, light blue, pale yellow, orange, dark red. */
const COLOR_STOPS = [
  [28, 44, 180],
  [76, 178, 240],
  [250, 243, 190],
  [240, 132, 56],
  [160, 14, 20],
];

/** COLOR_STEPS hex colours, weakest first. */
export const ARROW_COLORS: readonly string[] = Array.from({ length: COLOR_STEPS }, (_, step) => {
  const t = (step / (COLOR_STEPS - 1)) * (COLOR_STOPS.length - 1);
  const i = Math.min(Math.floor(t), COLOR_STOPS.length - 2);
  const channels = COLOR_STOPS[i].map((from, c) =>
    Math.round(from + (COLOR_STOPS[i + 1][c] - from) * (t - i)),
  );
  return '#' + channels.map((v) => v.toString(16).padStart(2, '0')).join('');
});

/** Head size relative to the arrow's length. */
const HEAD_LENGTH = 0.3;
const HEAD_WIDTH = 0.12;

/**
 * One SVG path per colour step ('' when unused), so thousands of arrows stay a
 * handful of elements. The strongest arrow is `length` Å long.
 */
export function arrowPaths(field: VectorField, length: number): string[] {
  const parts: string[][] = Array.from({ length: COLOR_STEPS }, () => []);
  const k = length / field.max;
  for (let i = 0; i < field.x.length; i++) {
    const fraction = Math.hypot(field.vx[i], field.vy[i]) / field.max;
    if (fraction < MIN_FRACTION) continue;
    const dx = field.vx[i] * k;
    const dy = field.vy[i] * k;
    // Centred on the grid point: an arrow starting there would show the current
    // up to half an arrow downstream of where it flows.
    const x = field.x[i] - dx / 2;
    const y = field.y[i] - dy / 2;
    const at = (along: number, across: number) =>
      `${(x + dx * along - dy * across).toFixed(3)} ${(y + dy * along + dx * across).toFixed(3)}`;
    const step = Math.min(COLOR_STEPS - 1, Math.floor(COLOR_STEPS * fraction));
    parts[step].push(
      `M${at(0, 0)}L${at(1, 0)}` +
        `M${at(1 - HEAD_LENGTH, HEAD_WIDTH)}L${at(1, 0)}L${at(1 - HEAD_LENGTH, -HEAD_WIDTH)}`,
    );
  }
  return parts.map((p) => p.join(''));
}

/** Index of the closest grid point, or null when none is within `maxDistance` Å. */
export function nearestPoint(
  field: VectorField,
  x: number,
  y: number,
  maxDistance: number,
): number | null {
  let best: number | null = null;
  let bestDistance = maxDistance;
  for (let i = 0; i < field.x.length; i++) {
    const distance = Math.hypot(field.x[i] - x, field.y[i] - y);
    if (distance <= bestDistance) {
      best = i;
      bestDistance = distance;
    }
  }
  return best;
}
