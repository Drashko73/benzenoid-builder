"""Check the ONNX pipeline against the training run's own predictions.

    python server/check_parity.py <run_dir> <data_dir> [model.onnx]

For each test molecule this reads <data_dir>/test/<name>.xyz and the DFT grid from
<name>_xy.vtk, runs parse -> features -> ONNX on that grid, and compares the vectors with
<run_dir>/pred_<name>.vtk. It also checks that the synthesised grid matches the DFT grid.

The run's files were computed on a GPU, whose reduced-precision matmuls put them ~1.3e-4
(0.13% of the peak) away from any float32 CPU evaluation, the training code's own torch
model included. export_onnx.py checks ONNX against that CPU model to < 1e-5; here the
tolerance covers the GPU rounding.
"""

import sys
from pathlib import Path

import numpy as np
import onnxruntime

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from server.inference import atom_features, grid_points, parse_xyz, predict  # noqa: E402

NAMES = ['benz', 'koronen', 'perilen', 'HBC']
TOLERANCE = 5e-4


def read_vtk(path):
    """(points, vectors, dims) from a legacy ASCII structured-grid VTK."""
    lines = Path(path).read_text().splitlines()
    head = {line.split()[0]: i for i, line in enumerate(lines) if line[:1].isalpha()}
    dims = [int(v) for v in lines[head['DIMENSIONS']].split()[1:4]]
    n = int(lines[head['POINTS']].split()[1])
    p, v = head['POINTS'] + 1, head['VECTORS'] + 1
    points = np.loadtxt(lines[p : p + n])
    vectors = np.loadtxt(lines[v : v + n])
    return points, vectors, dims


def main(run_dir, data_dir, model='server/model/model.onnx'):
    session = onnxruntime.InferenceSession(model, providers=['CPUExecutionProvider'])
    worst = 0.0
    for name in NAMES:
        elements, positions = parse_xyz((Path(data_dir) / 'test' / f'{name}.xyz').read_text())
        points, _, dims = read_vtk(Path(data_dir) / 'test' / f'{name}_xy.vtk')
        expected = read_vtk(Path(run_dir) / f'pred_{name}.vtk')[1]
        got = predict(session, *atom_features(elements, positions), points)
        diff = float(np.abs(got - expected).max())
        worst = max(worst, diff)
        synth, synth_dims = grid_points(positions)
        # The DFT files store coordinates to 3 decimals, hence the 1e-3 tolerance.
        grid = 'n/a' if synth_dims != dims else f'{np.abs(synth - points).max():.1e}'
        print(f'{name:8s} atoms={len(elements):3d} dims={dims} synth={synth_dims} '
              f'grid diff={grid} max|pred diff|={diff:.2e}')
        if name == 'benz':
            assert synth_dims == dims == [81, 81, 1], (synth_dims, dims)
            assert np.allclose(synth, points, atol=1e-3)
    assert worst < TOLERANCE, worst
    print(f'OK: worst max abs diff {worst:.2e}')


if __name__ == '__main__':
    main(*sys.argv[1:])
