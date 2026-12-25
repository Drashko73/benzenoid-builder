"""One-off: export a trained checkpoint to ONNX so the server needs no torch.

    CD_SRC=/path/to/training/src python server/export_onnx.py <run_dir>/best_model.pth \
        server/model/model.onnx

Needs torch, onnx and onnxruntime locally. The model is built from the hyperparameters in
the run's metrics.json (next to the checkpoint), then checked against the
training code's padded torch model on coronene from the training data (CD_SRC/../data/test/koronen.xyz).
"""

import json
import os
import sys
from pathlib import Path

import numpy as np
import onnxruntime
import torch

sys.path.insert(0, os.environ['CD_SRC'])
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from atoms_gnn import PaddedAtomQueryFieldNet, atom_features_from_xyz, read_xyz_file  # noqa: E402

from server.inference import atom_features, grid_points, parse_xyz, predict  # noqa: E402


def main(checkpoint, out):
    hp = json.loads((Path(checkpoint).parent / 'metrics.json').read_text())['hyperparameters']
    model = PaddedAtomQueryFieldNet(
        max_atoms=hp['max_atoms'],
        atom_feat_dim=hp['atom_feat_dim'],
        rbf_centers=hp['rbf_centers'],
        hidden=hp['hidden'],
        cutoff=hp['cutoff'],
    )
    model.load_state_dict(torch.load(checkpoint, map_location='cpu', weights_only=True))
    model.eval()

    coronene = Path(os.environ['CD_SRC']).parent / 'data' / 'test' / 'koronen.xyz'
    elements, positions = parse_xyz(coronene.read_text())
    atom_pos, atom_feat, atom_mask = atom_features(elements, positions)
    query_pos = grid_points(positions)[0].astype(np.float32)
    inputs = tuple(torch.from_numpy(a) for a in (atom_pos, atom_feat, query_pos, atom_mask))

    Path(out).parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        model,
        inputs,
        out,
        input_names=['atom_pos', 'atom_feat', 'query_pos', 'atom_mask'],
        output_names=['current'],
        dynamic_axes={
            'atom_pos': {0: 'N'},
            'atom_feat': {0: 'N'},
            'query_pos': {0: 'Q'},
            'atom_mask': {0: 'N'},
            'current': {0: 'Q'},
        },
        opset_version=17,
    )

    # Reference: the training code's own padded features and model, on CPU. The server's
    # unpadded numpy features + ONNX must reproduce it.
    pos, feat, mask = atom_features_from_xyz(*read_xyz_file(coronene), hp['max_atoms'])
    ref = [torch.tensor(a, dtype=torch.float32) for a in (pos, feat, query_pos, mask)]
    with torch.no_grad():
        expected = model(ref[0], ref[1], ref[2], ref[3]).numpy()
    session = onnxruntime.InferenceSession(out, providers=['CPUExecutionProvider'])
    got = predict(session, atom_pos, atom_feat, atom_mask, query_pos)
    diff = float(np.abs(got - expected).max())
    print(f'wrote {out}; max |onnx - torch| on coronene = {diff:.3e}')
    assert diff < 1e-5, diff


if __name__ == '__main__':
    main(*sys.argv[1:3])
