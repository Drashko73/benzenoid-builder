# Self-hosted Benzenoid Builder with current-density prediction

The builder and the prediction API on one server, over plain HTTP on a single port. The
page calls the API on its own origin (`/api/predict`), so no HTTPS and no CORS setup are
needed.

```
browser ──http──> web (nginx, port 8080)
                    ├── /        the builder (static files)
                    └── /api/    ──> predict (FastAPI + ONNX Runtime, internal only)
```

## Install

Needs Docker with the Compose plugin. Copy `benzenoid-selfhost.tar.gz` to the server, then:

```bash
tar -xzf benzenoid-selfhost.tar.gz
cd benzenoid-selfhost
docker load -i images.tar.gz
docker compose up -d
```

Open `http://<server>:8080`. To use another port: `WEB_PORT=80 docker compose up -d`.

`model/model.onnx` holds the model weights. If the bundle was built without them, copy
the file into `model/` before starting.

## Operate

```bash
docker compose ps              # both services; predict reports "healthy"
docker compose logs -f         # request logs
docker compose down            # stop
```

To upgrade, load the new `images.tar.gz` and run `docker compose up -d` again.

## Notes

- There is no authentication. Anyone who can reach the port can use the API, which runs
  one prediction at a time: from ~1 s (small molecules, fast CPU) to a few minutes (150 atoms
  on an older 4-core CPU); the page waits up to 5 minutes. Keep the port on a trusted network,
  or put it behind a reverse proxy with access control.
- The images are built for one CPU architecture (x86-64 unless the bundle says otherwise).

## Build the bundle

From the repository, with Docker running and the weights at `server/model/model.onnx`:

```bash
sh deploy/package.sh                        # x86-64 server
PLATFORM=linux/arm64 sh deploy/package.sh   # ARM server
```

The result is `deploy/out/benzenoid-selfhost.tar.gz`.
