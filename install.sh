#!/usr/bin/env bash
# Clip OS installer: system tools (macOS via Homebrew), Python venv for the face crop, a whisper model, then `clipos doctor`.
#   ./install.sh                 everything, whisper model "small"
#   ./install.sh --model medium  also fetch a bigger model (better for Hindi/Hinglish)
#   ./install.sh --no-system     skip brew/apt (you install ffmpeg + whisper.cpp yourself)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CACHE="${CLIPOS_CACHE:-$HOME/.cache/clipos}"
MODEL=small; SYSTEM=1
while [ $# -gt 0 ]; do case "$1" in --model) MODEL="$2"; shift 2;; --no-system) SYSTEM=0; shift;; *) echo "unknown option $1"; exit 1;; esac; done
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

if [ "$SYSTEM" = 1 ]; then
  if [ "$(uname)" = Darwin ]; then
    if command -v brew >/dev/null; then
      for pair in ffmpeg:ffmpeg whisper-cli:whisper-cpp node:node; do
        cmd=${pair%%:*}; pkg=${pair##*:}
        command -v "$cmd" >/dev/null || { say "brew install $pkg"; brew install "$pkg"; }
      done
    else echo "Homebrew not found (https://brew.sh). Install ffmpeg, whisper-cpp and node yourself, then re-run with --no-system."; fi
  else
    missing=""
    command -v ffmpeg >/dev/null || missing="$missing ffmpeg"
    command -v node >/dev/null || missing="$missing nodejs"
    [ -n "$missing" ] && echo "Install:$missing   (e.g. sudo apt install$missing python3-venv)"
    command -v whisper-cli >/dev/null || echo "whisper.cpp: build it from https://github.com/ggml-org/whisper.cpp and put whisper-cli on your PATH"
  fi
fi

say "Python venv for the face crop -> $CACHE/venv"
mkdir -p "$CACHE/models"
[ -x "$CACHE/venv/bin/python" ] || python3 -m venv "$CACHE/venv"
"$CACHE/venv/bin/python" -m pip install -q --upgrade pip
"$CACHE/venv/bin/python" -m pip install -q -r "$ROOT/requirements.txt"

say "Whisper model ggml-$MODEL.bin"
found=""
for d in "${CLIPOS_WHISPER_MODELS:-}" "$CACHE/models" "$HOME/.cache/whisper.cpp" "$HOME/.cache/hyperframes/whisper/models"; do
  [ -n "$d" ] && [ -f "$d/ggml-$MODEL.bin" ] && found="$d/ggml-$MODEL.bin" && break
done
if [ -n "$found" ]; then echo "already have $found"
else curl -L --fail --progress-bar -o "$CACHE/models/ggml-$MODEL.bin.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$MODEL.bin" && mv "$CACHE/models/ggml-$MODEL.bin.part" "$CACHE/models/ggml-$MODEL.bin"; fi

say "Node packages (optional SDK for --engine api)"
(cd "$ROOT" && npm install --silent --no-audit --no-fund) || echo "npm install failed: only --engine api needs it"

if [ -d "$HOME/.local/bin" ] || mkdir -p "$HOME/.local/bin" 2>/dev/null; then
  ln -sf "$ROOT/src/cli.mjs" "$HOME/.local/bin/clipos" && chmod +x "$ROOT/src/cli.mjs"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "add ~/.local/bin to your PATH to run 'clipos' from anywhere";; esac
fi

say "clipos doctor"
node "$ROOT/src/cli.mjs" doctor
