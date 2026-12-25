import { describe, expect, it } from 'vitest';
import { parseVtk } from '../src/core';

/** The prediction service's exact layout, with a 1 × 2 grid. */
const VTK = [
  '# vtk DataFile Version 3.0',
  'Predicted current density vector field',
  'ASCII',
  '',
  'DATASET STRUCTURED_GRID',
  'DIMENSIONS 1 2 1',
  'POINTS 2 float',
  '    -1.000000  0.250000  0.529177',
  '     2.000000 -0.000000  0.529177',
  '',
  'POINT_DATA 2',
  'VECTORS point_vectors float',
  '     3.000000  4.000000  0.000000',
  '     0.000000 -1.000000  9.000000',
  '',
].join('\n');

describe('parseVtk', () => {
  it('reads points and vectors, ignoring the out-of-plane part', () => {
    const field = parseVtk(VTK);
    expect([...field.x]).toEqual([-1, 2]);
    expect(field.y[0]).toBe(0.25);
    expect(field.y[1]).toBeCloseTo(0);
    expect([...field.vx]).toEqual([3, 0]);
    expect([...field.vy]).toEqual([4, -1]);
    expect(field.max).toBe(5);
  });

  it('accepts Windows line endings', () => {
    expect(parseVtk(VTK.replace(/\n/g, '\r\n'))).toEqual(parseVtk(VTK));
  });

  const lastRow = '     0.000000 -1.000000  9.000000\n';
  it.each([
    ['an empty answer', ''],
    ['a web page', '<!doctype html><html></html>'],
    ['a truncated file', VTK.replace(lastRow, '')],
    ['an extra row', VTK + lastRow],
    ['text instead of a number', VTK.replace('3.000000  4.000000', 'abc  4.000000')],
    ['nan', VTK.replace('3.000000  4.000000', 'nan  4.000000')],
    ['a nan position', VTK.replace('-1.000000  0.250000', 'nan  0.250000')],
    ['dimensions that do not match', VTK.replace('DIMENSIONS 1 2 1', 'DIMENSIONS 3 2 1')],
    ['a vector count that does not match', VTK.replace('POINT_DATA 2', 'POINT_DATA 3')],
    [
      'a field that is zero everywhere',
      VTK.replace('3.000000  4.000000', '0.000000  0.000000').replace(
        '-1.000000  9',
        '0.000000  9',
      ),
    ],
  ])('rejects %s', (_name, text) => {
    expect(text).not.toBe(VTK);
    expect(() => parseVtk(text)).toThrow(/prediction file/);
  });
});
