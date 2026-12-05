#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
ROOT="$PWD"
export SANGEETKAR_CACHE="${SANGEETKAR_CACHE:-$ROOT/.cache}"
export DEMUCS_MLX_CACHE_DIR="${DEMUCS_MLX_CACHE_DIR:-$SANGEETKAR_CACHE/models/demucs}"
export HF_HOME="${HF_HOME:-$SANGEETKAR_CACHE/huggingface}"
export HF_HUB_DISABLE_XET="${HF_HUB_DISABLE_XET:-1}"
export PIP_CACHE_DIR="$SANGEETKAR_CACHE/pip"
PORT="${SANGEETKAR_PORT:-8765}"

if ! command -v python3 >/dev/null 2>&1; then
  printf 'Sangeetkar requires Python 3.13. See README.md for setup.\n' >&2
  exit 1
fi

if ! python3 -c 'import platform, sys; sys.exit(not (platform.system() == "Darwin" and platform.machine() == "arm64" and sys.version_info[:2] == (3, 13)))'; then
  printf 'Use a native arm64 Python 3.13 on macOS. See README.md.\n' >&2
  exit 1
fi

if [[ -z "${SANGEETKAR_LOCK_FD:-}" ]]; then
  exec python3 -m backend.startup "$PORT"
fi

for program in node npm ffmpeg ffprobe; do
  if ! command -v "$program" >/dev/null 2>&1; then
    printf 'Sangeetkar requires %s. See README.md for setup.\n' "$program" >&2
    exit 1
  fi
done
if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major >= 24 || (major === 22 && minor >= 12) ? 0 : 1)'; then
  printf 'Use Node.js 24 LTS or Node.js 22.12 and up within the 22.x series.\n' >&2
  exit 1
fi

mkdir -p "$SANGEETKAR_CACHE"
if [[ ! -x .venv/bin/python ]]; then
  python3 -m venv .venv
fi
PYTHON="$ROOT/.venv/bin/python"
lock_hash() { shasum -a 256 "$1" | cut -d ' ' -f 1; }

python_lock="$(lock_hash backend/requirements.txt)"
if [[ "$(cat .venv/.requirements 2>/dev/null || true)" != "$python_lock" ]]; then
  "$PYTHON" -m pip install --disable-pip-version-check -r backend/requirements.txt
  printf '%s\n' "$python_lock" > .venv/.requirements
fi

node_lock="$(lock_hash frontend/package-lock.json)"
if [[ "$(cat frontend/node_modules/.sangeetkar-lock 2>/dev/null || true)" != "$node_lock" ]]; then
  npm --prefix frontend ci --cache "$SANGEETKAR_CACHE/npm" --no-audit --no-fund
  printf '%s\n' "$node_lock" > frontend/node_modules/.sangeetkar-lock
fi

export SSL_CERT_FILE="${SSL_CERT_FILE:-$("$PYTHON" -m certifi)}"
if [[ ! -s "$DEMUCS_MLX_CACHE_DIR/htdemucs.safetensors" || ! -s "$DEMUCS_MLX_CACHE_DIR/htdemucs_config.json" || ! -s "$SANGEETKAR_CACHE/models/rmvpe.onnx" ]]; then
  printf 'Downloading the Demucs MLX and RMVPE weights. This is a one-time setup (~505 MB).\n'
  "$PYTHON" -m backend.download_models
fi

npm --prefix frontend run build
printf '\nStarting Sangeetkar at http://127.0.0.1:%s\nPress Ctrl+C to stop.\n\n' "$PORT"
exec "$PYTHON" -m uvicorn backend.main:app --host 127.0.0.1 --port "$PORT"
