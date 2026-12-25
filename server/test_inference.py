import numpy as np
import pytest
from fastapi.testclient import TestClient

from server import app as app_module
from server.inference import (
    BOHR,
    MAX_ATOMS,
    atom_features,
    grid_points,
    parse_xyz,
    predict,
    run,
    to_vtk,
)

# Benzene as the builder exports it: atomic numbers, centroid at the origin, z = 0.
BENZENE = """    12

     6              0.000000    1.420000    0.000000
     6              1.229756    0.710000    0.000000
     6              1.229756   -0.710000    0.000000
     6              0.000000   -1.420000    0.000000
     6             -1.229756   -0.710000    0.000000
     6             -1.229756    0.710000    0.000000
     1              0.000000    2.510000    0.000000
     1              2.173727    1.255000    0.000000
     1              2.173727   -1.255000    0.000000
     1              0.000000   -2.510000    0.000000
     1             -2.173727   -1.255000    0.000000
     1             -2.173727    1.255000    0.000000
"""


class FakeSession:
    """Stands in for onnxruntime: returns the query positions as the 'field'."""

    def __init__(self):
        self.calls = []

    def run(self, _outputs, feeds):
        self.calls.append({k: v.shape for k, v in feeds.items()})
        return [feeds['query_pos'].copy()]


def xyz(rows):
    return f'{len(rows)}\n\n' + ''.join(f'{e} {x} {y} {z}\n' for e, x, y, z in rows)


def test_parse_accepts_numbers_and_symbols():
    elements, pos = parse_xyz(BENZENE)
    assert elements == ['C'] * 6 + ['H'] * 6 and pos.shape == (12, 3)
    assert parse_xyz(xyz([('C', 0, 0, 0), ('h', 1, 0, 0)]))[0] == ['C', 'H']


@pytest.mark.parametrize(
    'text, message',
    [
        ('', 'Empty'),
        ('abc\n\nC 0 0 0\n', 'atom count'),
        ('0\n\n', 'between 1 and'),
        (xyz([('C', 0, 0, 0)] * (MAX_ATOMS + 1)), 'between 1 and'),
        ('2\n\nC 0 0 0\n', 'lists 1'),
        (xyz([('N', 0, 0, 0)]), 'only H and C'),
        (xyz([('8', 0, 0, 0)]), 'only H and C'),
        (xyz([('C', 'nan', 0, 0)]), 'finite'),
        (xyz([('C', 'x', 0, 0)]), 'numbers'),
        (xyz([('C', 0, 0, 0.5)]), 'planar'),
        (xyz([('C', 51, 0, 0)]), 'within'),
        ('1\n\nC 0 0\n', 'element x y z'),
    ],
)
def test_parse_rejects(text, message):
    with pytest.raises(ValueError, match=message):
        parse_xyz(text)


def test_benzene_features():
    pos, feat, mask = atom_features(*parse_xyz(BENZENE))
    assert pos.dtype == feat.dtype == mask.dtype == np.float32
    assert mask.tolist() == [1.0] * 12
    # Each C sees 2 C at 1.42, its H at 1.09 and the 2 neighbouring H at 2.18 Å (< 2.2).
    far_h = np.hypot(2.173727, 1.255 - 1.42)
    np.testing.assert_allclose(feat[0], [1, 0, 5 / 20, (2 * 1.42 + 1.09 + 2 * far_h) / 5 / 2], rtol=1e-5)
    # Each H sees its own C at 1.09 and the two neighbouring C at 2.18 Å.
    np.testing.assert_allclose(feat[6], [0, 1, 3 / 20, (1.09 + 2 * far_h) / 3 / 2], rtol=1e-5)


def test_lone_atom_has_zero_neighbour_features():
    _, feat, _ = atom_features(*parse_xyz(xyz([('C', 0, 0, 0), ('C', 5, 0, 0)])))
    assert feat[:, 2:].tolist() == [[0, 0], [0, 0]]


def test_carbons_come_first():
    pos, feat, _ = atom_features(*parse_xyz(xyz([('H', 1, 0, 0), ('C', 0, 0, 0)])))
    assert pos[:, 0].tolist() == [0, 1] and feat[:, 0].tolist() == [1, 0]


def test_grid_sizes():
    points, dims = grid_points(parse_xyz(BENZENE)[1])
    assert dims == [81, 81, 1] and points.shape == (6561, 3)
    np.testing.assert_allclose(points[0], [-20 * BOHR, -20 * BOHR, BOHR])
    np.testing.assert_allclose(points[1, 1] - points[0, 1], 0.5 * BOHR)  # y is the fast axis
    assert np.all(points[:81, 0] == points[0, 0])
    assert grid_points(np.array([[8.0, 0, 0]]))[1] == [97, 97, 1]  # 15.1 + 8 bohr -> 24
    assert grid_points(np.array([[10.0, 0, 0]]))[1] == [113, 113, 1]  # 26.9 bohr -> 28


def test_predict_chunks():
    session = FakeSession()
    q = np.arange(2500 * 3, dtype=np.float32).reshape(2500, 3)
    out = predict(session, *atom_features(*parse_xyz(BENZENE)), q)
    np.testing.assert_array_equal(out, q)
    assert [c['query_pos'] for c in session.calls] == [(1024, 3), (1024, 3), (452, 3)]
    big = atom_features(*parse_xyz(xyz([('C', i * 0.3, 0, 0) for i in range(MAX_ATOMS)])))
    session.calls.clear()
    np.testing.assert_array_equal(predict(session, *big, q), q)
    assert session.calls[0]['query_pos'] == (436, 3)  # 64 Ki pairs / 150 atoms


def test_vtk_format():
    points = np.array([[-1.0, 0.25, 0.529177], [2.0, -0.0000001, 1.0]])
    vectors = np.array([[0.1, -0.2, 0.0], [1e-7, 2.5, -3.0]], dtype=np.float32)
    assert to_vtk(points, vectors, [1, 2, 1]) == (
        '# vtk DataFile Version 3.0\n'
        'Predicted current density vector field\n'
        'ASCII\n'
        '\n'
        'DATASET STRUCTURED_GRID\n'
        'DIMENSIONS 1 2 1\n'
        'POINTS 2 float\n'
        '    -1.000000  0.250000  0.529177\n'
        '     2.000000 -0.000000  1.000000\n'
        '\n'
        'POINT_DATA 2\n'
        'VECTORS point_vectors float\n'
        '     0.100000 -0.200000  0.000000\n'
        '     0.000000  2.500000 -3.000000\n'
    )


@pytest.fixture
def client():
    app_module.app.state.session = FakeSession()
    with TestClient(app_module.app) as c:
        yield c
    app_module.app.state.session = None


def test_health(client):
    assert client.get('/health').json() == {'status': 'ok'}


def test_predict_endpoint(client):
    r = client.post('/predict', content=BENZENE, headers={'Content-Type': 'text/plain'})
    assert r.status_code == 200
    assert r.headers['content-disposition'] == 'attachment; filename=prediction.vtk'
    assert r.headers['content-type'].startswith('text/plain')
    assert r.text == run(FakeSession(), BENZENE)
    assert 'DIMENSIONS 81 81 1\n' in r.text


def test_predict_rejects_bad_xyz(client):
    r = client.post('/predict', content=xyz([('N', 0, 0, 0)]))
    assert r.status_code == 422 and 'only H and C' in r.json()['detail']


def test_predict_rejects_large_body(client):
    assert client.post('/predict', content='x' * (64 * 1024 + 1)).status_code == 413


def test_cors_allows_dev_origin(client):
    r = client.options(
        '/predict',
        headers={'Origin': 'http://localhost:5173', 'Access-Control-Request-Method': 'POST'},
    )
    assert r.headers['access-control-allow-origin'] == 'http://localhost:5173'
