#!/usr/bin/env python3
"""Roman-script Hinglish captions for Hindi/Hinglish clips.

Whisper's Hindi *word* timings are garbled, but its *sentence* timings are good. So:

  clipos hinglish segs  <slug> <cid>            transcribes the clip (whisper medium, hi) and prints numbered
                                                segments: "<n> <from>-<to> <devanagari>"
  clipos hinglish write <slug> <cid> <file.txt> file has one Roman line per segment ("<n> text"; blank text = drop).
                                                Words are spread over each segment by length and written as the
                                                per-clip transcript cache that `build` reads.

Then `clipos build <slug> --ids <cid>` uses these captions (cache hit, whisper isn't re-run).
Claude Code can write the Roman lines for you: ask it to "make Hinglish captions for c03".
"""
import json, os, subprocess, sys

HOME = os.path.abspath(os.environ.get("CLIPOS_HOME") or os.path.expanduser("~/clipos"))
CACHE = os.path.abspath(os.environ.get("CLIPOS_CACHE") or os.path.expanduser("~/.cache/clipos"))
MODEL_DIRS = [d for d in [os.environ.get("CLIPOS_WHISPER_MODELS"), os.path.join(CACHE, "models"),
              os.path.expanduser("~/.cache/whisper.cpp"), os.path.expanduser("~/.cache/hyperframes/whisper/models")] if d]


def model():
    for name in ("medium", "small"):
        for d in MODEL_DIRS:
            f = os.path.join(d, f"ggml-{name}.bin")
            if os.path.exists(f):
                return f
    sys.exit("no multilingual whisper model found: run ./install.sh --model medium")


def clip(slug, cid):
    d = os.path.join(HOME, "projects", slug)
    c = next(x for x in json.load(open(os.path.join(d, "candidates.json")))["clips"] if x["id"] == cid)
    a, b = c["start"], c["end"]
    return d, a, b, os.path.join(d, "work", f"{cid}_{a:.2f}-{b:.2f}")


def segs(slug, cid):
    d, a, b, base = clip(slug, cid)
    wav = base + ".wav"
    if not os.path.exists(wav):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(a), "-to", str(b), "-i", os.path.join(d, "work/audio.wav"),
                        "-c:a", "pcm_s16le", wav], check=True)
    seg = base + ".seg"
    if not os.path.exists(seg + ".json"):
        subprocess.run(["whisper-cli", "-m", model(), "-f", wav, "-l", "hi", "-mc", "0", "-oj", "-of", seg,
                        "-t", str(max(2, (os.cpu_count() or 4) - 2)), "-np"],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    S = json.load(open(seg + ".json", encoding="utf-8", errors="replace"))["transcription"]
    for i, s in enumerate(S, 1):
        print(f'{i} {s["offsets"]["from"]/1000:.2f}-{s["offsets"]["to"]/1000:.2f} {s["text"].strip()}')


def write(slug, cid, txt):
    d, a, b, base = clip(slug, cid)
    S = json.load(open(base + ".seg.json", encoding="utf-8", errors="replace"))["transcription"]
    lines = {}
    for ln in open(txt, encoding="utf-8"):
        ln = ln.rstrip("\n")
        if not ln.strip():
            continue
        n, _, t = ln.partition(" ")
        lines[int(n)] = t.strip()
    out = []
    for i, s in enumerate(S, 1):
        words = lines.get(i, "").split()
        if not words:
            continue
        t0, t1 = s["offsets"]["from"], s["offsets"]["to"]
        w = [len(x) + 2 for x in words]
        tot, acc = sum(w), 0
        for x, wl in zip(words, w):
            f = t0 + (t1 - t0) * acc / tot
            acc += wl
            e = t0 + (t1 - t0) * acc / tot
            out.append({"text": " " + x, "offsets": {"from": int(f), "to": int(e)}})
    json.dump({"transcription": out, "romalign": True}, open(base + ".json", "w", encoding="utf-8"), ensure_ascii=False)
    print(f"{len(out)} words -> {base}.json")


if __name__ == "__main__":
    if len(sys.argv) < 4 or sys.argv[1] not in ("segs", "write"):
        sys.exit(__doc__)
    cmd, slug, cid = sys.argv[1:4]
    segs(slug, cid) if cmd == "segs" else write(slug, cid, sys.argv[4])
