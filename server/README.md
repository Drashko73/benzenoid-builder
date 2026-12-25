# Current-density prediction API

A small HTTP service that predicts the induced current-density vector field of a planar
hydrocarbon (H and C only, up to 150 atoms). Send it an `.xyz` file and it returns a
`.vtk` structured grid you can open in ParaView. The builder's **Predict current density**
button calls it.

The model runs with ONNX Runtime (no PyTorch on the server). The weights are not part of
this repository: you supply `model/model.onnx` and it is mounted at runtime.

## API

| Method | Path       | Body                    | Response                                          |
| ------ | ---------- | ----------------------- | ------------------------------------------------- |
| `POST` | `/predict` | `.xyz` text, max 64 KB  | `text/plain` VTK, `attachment; filename=prediction.vtk` |
| `GET`  | `/health`  |                         | `{"status": "ok"}`                                |

```bash
curl --data-binary @coronene.xyz -H 'Content-Type: text/plain' http://localhost:8000/predict -o prediction.vtk
```

The `.xyz` is the builder's export: an atom count, a comment line, then rows of
`Z-or-symbol x y z` in Å, with the molecule in the z = 0 plane (|z| < 0.5 Å) and centred
near the origin. Invalid input gets `422 {"detail": "..."}`, an oversized body `413`.

The field is evaluated on a square grid 1 bohr above the molecular plane with 0.5 bohr
spacing. The box half-width is 20 or 24 bohr, or larger for big molecules, so that it
reaches at least 8 bohr past the outermost atom.

## Run locally

```bash
pip install -r server/requirements-dev.txt
MODEL_PATH=server/model/model.onnx uvicorn server.app:app --port 8000
pytest server
```

`ALLOWED_ORIGINS` (comma-separated, default `http://localhost:5173`) lists the pages that
may call the API from a browser.

## Export the model

`export_onnx.py` converts a training checkpoint to ONNX. It is run once, on a machine that
has PyTorch, `onnx`, `onnxruntime` and the training source:

```bash
CD_SRC=/path/to/training/src python server/export_onnx.py <run_dir>/best_model.pth server/model/model.onnx
```

The script reads the architecture from `<run_dir>/metrics.json` and checks the ONNX model
against the original PyTorch model (max abs difference < 1e-5).
`check_parity.py <run_dir> <data_dir>` additionally compares the full pipeline with the
training run's saved predictions for the test molecules.

## Deploy

```bash
cd server
ALLOWED_ORIGINS=https://<user>.github.io docker compose up -d --build
```

The container serves plain HTTP on port 8000, runs as a non-root user, mounts
`./model` read-only at `/model`, and is limited to 1 GB of memory. It runs one prediction
at a time.

**Put it behind HTTPS.** The builder is served over `https://`, and browsers block calls
from an HTTPS page to an `http://` API (mixed content). Terminate TLS in a reverse proxy
(Caddy, nginx, Traefik, a tunnel, ...) and build the page with
`VITE_PREDICT_URL=https://your-api-host`. There is no authentication, since the API is
called from a public page; add rate limiting at the proxy if it gets abused.

To avoid HTTPS altogether, serve the page from the same server as the API:
[`deploy/`](../deploy/README.md) packages both behind one nginx on a single HTTP port.
