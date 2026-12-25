#!/usr/bin/env sh
# Builds the self-hosted bundle: both Docker images, the compose file, the server README
# and (if present) the model weights, in deploy/out/benzenoid-selfhost.tar.gz.
#
#   sh deploy/package.sh                        # for an x86-64 server
#   PLATFORM=linux/arm64 sh deploy/package.sh   # for an ARM server (e.g. Raspberry Pi, Graviton)
set -eu
cd "$(dirname "$0")/.."

PLATFORM="${PLATFORM:-linux/amd64}"
OUT=deploy/out/benzenoid-selfhost

docker build --platform "$PLATFORM" -f deploy/web.Dockerfile -t benzenoid-web:latest .
docker build --platform "$PLATFORM" -t current-density-api:latest server

rm -rf deploy/out
mkdir -p "$OUT/model"
docker save benzenoid-web:latest current-density-api:latest | gzip > "$OUT/images.tar.gz"
cp deploy/docker-compose.yml "$OUT/"
cp deploy/README.md "$OUT/"
if [ -f server/model/model.onnx ]; then
  cp server/model/model.onnx "$OUT/model/"
else
  echo "warning: server/model/model.onnx not found; copy it into model/ on the server" >&2
fi

tar -czf deploy/out/benzenoid-selfhost.tar.gz -C deploy/out benzenoid-selfhost
echo "built deploy/out/benzenoid-selfhost.tar.gz ($PLATFORM)"
