"""Current-density prediction pipeline: .xyz text -> query grid -> ONNX model -> .vtk text.

numpy + onnxruntime only. The feature, grid and VTK conventions are fixed by the model's
training data; check_parity.py guards them against the training run's own predictions.
"""

import math

import numpy as np

MAX_ATOMS = 150  # the model was trained with this many atom slots
MAX_ABS_Z = 0.5  # Å; the model only knows planar molecules in the z = 0 plane
MAX_ABS_COORD = 50.0  # Å; bounds the query grid (and so the inference time)
ELEMENTS = {'1': 'H', '6': 'C', 'H': 'H', 'C': 'C'}

BOND_CUTOFF = 2.2  # Å, neighbour radius for the per-atom features
COORD_SCALE = 20.0
DIST_SCALE = 2.0

BOHR = 0.529177210903  # Å per bohr
SPACING_BOHR = 0.5
PLANE_BOHR = 1.0  # the field is evaluated 1 bohr above the molecular plane
CLEARANCE_BOHR = 8.0
SNAP_BOHR = 4
STANDARD_HALF_WIDTHS_BOHR = (20, 24)

CHUNK = 1024  # query points per model call
# Peak memory is ~5 KB per (query, atom) pair: 1024 x 150 atoms would need ~800 MB, so big
# molecules get smaller chunks (~400 MB process peak) at no measurable cost in speed.
MAX_PAIRS = 64 * 1024


def parse_xyz(text):
    """Return (elements, positions) for an H/C .xyz. Raises ValueError with a readable message."""
    lines = text.splitlines()
    if not lines or not lines[0].strip():
        raise ValueError('Empty .xyz: the first line must be the atom count.')
    try:
        n = int(lines[0].split()[0])
    except ValueError:
        raise ValueError('The first line of the .xyz must be the atom count.') from None
    if not 1 <= n <= MAX_ATOMS:
        raise ValueError(f'The molecule has {n} atoms; between 1 and {MAX_ATOMS} are supported.')
    rows = [line.split() for line in lines[2:] if line.strip()]
    if len(rows) != n:
        raise ValueError(f'The .xyz declares {n} atoms but lists {len(rows)}.')
    elements, positions = [], []
    for i, row in enumerate(rows, start=1):
        if len(row) < 4:
            raise ValueError(f'Atom {i}: expected "element x y z".')
        element = ELEMENTS.get(row[0].capitalize())
        if element is None:
            raise ValueError(f'Atom {i}: element "{row[0]}" is not supported (only H and C).')
        try:
            xyz = [float(v) for v in row[1:4]]
        except ValueError:
            raise ValueError(f'Atom {i}: coordinates must be numbers.') from None
        if not all(math.isfinite(v) for v in xyz):
            raise ValueError(f'Atom {i}: coordinates must be finite.')
        if abs(xyz[2]) >= MAX_ABS_Z:
            raise ValueError(f'Atom {i}: the molecule must be planar (|z| < {MAX_ABS_Z} Å).')
        if max(abs(v) for v in xyz) > MAX_ABS_COORD:
            raise ValueError(f'Atom {i}: coordinates must be within ±{MAX_ABS_COORD} Å.')
        elements.append(element)
        positions.append(xyz)
    return elements, np.array(positions, dtype=np.float64)


def atom_features(elements, positions):
    """(atom_pos, atom_feat, atom_mask), carbons first: [is_C, is_H, n_neigh/20, mean_dist/2]."""
    order = [i for i, e in enumerate(elements) if e == 'C'] + [
        i for i, e in enumerate(elements) if e == 'H'
    ]
    pos = positions[order]
    is_c = np.array([elements[i] == 'C' for i in order], dtype=np.float64)
    dist = np.linalg.norm(pos[:, None, :] - pos[None, :, :], axis=-1)
    neigh = dist <= BOND_CUTOFF
    np.fill_diagonal(neigh, False)
    count = neigh.sum(axis=1)
    mean = np.where(count > 0, (dist * neigh).sum(axis=1) / np.maximum(count, 1), 0.0)
    feat = np.column_stack([is_c, 1.0 - is_c, count / COORD_SCALE, mean / DIST_SCALE])
    return (
        pos.astype(np.float32),
        feat.astype(np.float32),
        np.ones(len(pos), dtype=np.float32),
    )


def half_width_for(positions):
    """Smallest square half-width (bohr) that leaves CLEARANCE_BOHR past the outermost atom."""
    needed = float(np.abs(positions[:, :2]).max()) / BOHR + CLEARANCE_BOHR
    for standard in STANDARD_HALF_WIDTHS_BOHR:
        if needed <= standard:
            return standard
    return int(math.ceil(needed / SNAP_BOHR) * SNAP_BOHR)


def grid_points(positions):
    """(points, dims): a square grid at z = 1 bohr, x-major with y as the fast axis."""
    half = half_width_for(positions)
    n = int(round(2 * half / SPACING_BOHR)) + 1
    axis = np.linspace(-half * BOHR, half * BOHR, n)
    xx, yy = np.meshgrid(axis, axis, indexing='ij')
    points = np.column_stack([xx.ravel(), yy.ravel(), np.full(xx.size, PLANE_BOHR * BOHR)])
    return points, [n, n, 1]


def predict(session, atom_pos, atom_feat, atom_mask, query_pos):
    """(Q, 3) current-density vectors, evaluated in chunks of query points."""
    query = np.asarray(query_pos, dtype=np.float32)
    step = min(CHUNK, MAX_PAIRS // len(atom_pos))
    out = [
        session.run(
            None,
            {
                'atom_pos': atom_pos,
                'atom_feat': atom_feat,
                'query_pos': query[i : i + step],
                'atom_mask': atom_mask,
            },
        )[0]
        for i in range(0, len(query), step)
    ]
    return np.concatenate(out) if out else np.zeros((0, 3), dtype=np.float32)


def to_vtk(points, vectors, dims):
    """Legacy ASCII structured-grid VTK, in the same layout as the training data."""
    lines = [
        '# vtk DataFile Version 3.0',
        'Predicted current density vector field',
        'ASCII',
        '',
        'DATASET STRUCTURED_GRID',
        f'DIMENSIONS {dims[0]} {dims[1]} {dims[2]}',
        f'POINTS {len(points)} float',
    ]
    lines += [f'    {p[0]: .6f} {p[1]: .6f} {p[2]: .6f}' for p in points.tolist()]
    lines += ['', f'POINT_DATA {len(vectors)}', 'VECTORS point_vectors float']
    lines += [f'    {v[0]: .6f} {v[1]: .6f} {v[2]: .6f}' for v in np.asarray(vectors).tolist()]
    return '\n'.join(lines) + '\n'


def run(session, xyz_text):
    """The whole pipeline: .xyz text -> .vtk text."""
    elements, positions = parse_xyz(xyz_text)
    points, dims = grid_points(positions)
    vectors = predict(session, *atom_features(elements, positions), points)
    return to_vtk(points, vectors, dims)
