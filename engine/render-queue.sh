#!/usr/bin/env bash
# Usage: render-queue.sh <project-dir> <quality> id1 id2 ...   (one render at a time; HyperFrames check before each)
# The check sometimes fails with a headless "AudioContext ... audio device" error; it retries once.
P=$1; Q=$2; shift 2
HF=${CLIPOS_HYPERFRAMES:-hyperframes@0.6.97}
mkdir -p "$P/renders"
ok() { npm run check > check.log 2>&1 && ! grep -q "[1-9][0-9]* error(s)" check.log; }
for id in "$@"; do
  cd "$P/reels/$id" || continue
  if ok || { sleep 5; ok; }; then
    if npx --yes "$HF" render --quality "$Q" --protocol-timeout 1200000 --output "../../renders/${id}_$Q.mp4" > render.log 2>&1
    then echo "OK $id -> renders/${id}_$Q.mp4"; else echo "RENDER FAIL $id (see reels/$id/render.log)"; fi
  else echo "CHECK FAIL $id (see reels/$id/check.log)"; fi
done
