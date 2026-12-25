/**
 * Reader for the predicted current density: a legacy ASCII VTK structured grid
 * with one vector per point, as the prediction service writes it.
 */

/** Parallel arrays, one entry per grid point. Positions in Å, in the export frame. */
export interface VectorField {
  x: Float64Array;
  y: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  /** Largest in-plane strength, always > 0. */
  max: number;
}

const LAYOUT =
  /DIMENSIONS +(\d+) +(\d+) +(\d+)\s+POINTS +(\d+) +\w+\s([\s\S]*?)POINT_DATA +(\d+)\s+VECTORS +\S+ +\w+\s([\s\S]*)$/;

function numbers(text: string, count: number): number[] {
  const values = text.trim().split(/\s+/).map(Number);
  if (values.length !== count || !values.every(Number.isFinite)) {
    throw new Error('the prediction file is incomplete or damaged');
  }
  return values;
}

/** Throws Error with a readable message when the text is not a usable prediction. */
export function parseVtk(text: string): VectorField {
  const match = LAYOUT.exec(text);
  if (!match) throw new Error('the answer is not a prediction file');
  const n = Number(match[4]);
  if (Number(match[1]) * Number(match[2]) * Number(match[3]) !== n || Number(match[6]) !== n) {
    throw new Error('the prediction file is incomplete or damaged');
  }
  const points = numbers(match[5], 3 * n);
  const vectors = numbers(match[7], 3 * n);
  // The grid is one flat layer and the out-of-plane part is negligible, so z is dropped.
  const column = (rows: number[], c: number) =>
    Float64Array.from({ length: n }, (_, i) => rows[3 * i + c]);
  const vx = column(vectors, 0);
  const vy = column(vectors, 1);
  let max = 0;
  for (let i = 0; i < n; i++) max = Math.max(max, Math.hypot(vx[i], vy[i]));
  if (max === 0) throw new Error('the prediction file is zero everywhere');
  return { x: column(points, 0), y: column(points, 1), vx, vy, max };
}
