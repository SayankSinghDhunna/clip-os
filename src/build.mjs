// build: each ticked candidate -> specs/<id>.json -> engine/build.mjs -> reels/<id>/ (base.mp4 + HyperFrames index.html)
import fs from "node:fs";
import path from "node:path";
import { readPicks } from "./find.mjs";
import { ENGINE, ffmpegLog, fixDrift, loadProject, python, readJSON, run, silences, transcribe, writeJSON } from "./lib.mjs";

// Layout follows the source: 16:9 -> 4:5 face-centred window with the hook headline above it;
// vertical -> full-bleed 9:16 with a hook card for the first ~3 s.
export const LAYOUTS = {
  square: { layout: "square", zoom: 1.15, y: 0.42, hookStays: true, hookSize: 84, style: { capY: 1480, capSize: 80, vTop: 470 } },
  full: { layout: "full", zoom: 1, y: 0.45, hookStays: false, hookSize: 100, style: { capY: 1260, capSize: 84 } },
};

const BASE = { ink: "#0B0B0C", cream: "#F2F0EB", brand: "#0B0B0C", deep: "#1F1F22" };
// quote look: the colour block rotates per clip
const QUOTE_COLOURS = ["#2F6BFF", "#14B88A", "#F5A524", "#8B5CF6", "#FF6B4A"];

// Looks (templates). Each is a style preset on engine/build.mjs plus an optional patch of the built reel
// (extra CSS, SFX volume, an ffmpeg colour grade). Add your own here.
export const LOOKS = {
  // yellow word-pop highlights, punch + whoosh on every cut
  clean: () => ({ style: { accent: "#FFC93C" } }),
  // serious, honest, reflective: black-and-white footage, white captions, key words underlined, no flash, quiet SFX
  mono: () => ({ style: { accent: "#FFFFFF", accent2: "#FFFFFF" }, grade: "hue=s=0", sfxVol: 0.2,
    css: `.cap .hi, #hook .big .hi { text-decoration: underline; text-decoration-thickness: 8px; text-underline-offset: 12px; }
      #flash { display: none; }` }),
  // a strong opinion: full colour, hook as a big quote card on a colour block, captions highlighted in that colour
  quote: (n) => { const c = QUOTE_COLOURS[n % QUOTE_COLOURS.length]; return { style: { accent: c }, panel: true,
    css: `#hook.panel { background: ${c}; } #hook .big { -webkit-text-stroke: 0; } #hook .big .hi { color: ${BASE.ink}; }
      #hook .kick { background: ${BASE.ink}; color: ${BASE.cream}; }` }; },
};
// `--template tone` picks the look from the tone `find` tagged on each clip
const TONE_LOOK = { serious: "mono", story: "mono", opinion: "quote", hype: "clean", "screen-demo": "clean" };

const norm = (w) => w.toLowerCase().replace(/[^a-z0-9%+~<]/g, "");
// Claude sometimes returns a phrase ("3 seconds") where we match single words: split, normalise, dedupe
export const words2 = (list) => [...new Set((list || []).flatMap((h) => String(h).split(/\s+/)).map(norm).filter(Boolean))];

export async function build(slug, opt) {
  if (!slug) throw new Error("usage: clipos build <slug> [--ids c01,c04] [--template clean|mono|quote|tone] [--layout square|full] [--fast]");
  const p = loadProject(slug);
  const candFile = path.join(p.dir, "candidates.json");
  if (!fs.existsSync(candFile)) throw new Error(`no candidates yet: run clipos find ${slug}`);
  const cand = readJSON(candFile).clips;
  // optional <project>/fixes.json: [["chat GBT", "ChatGPT"], ...] caption corrections for whisper mishears
  const fixesFile = path.join(p.dir, "fixes.json");
  const fixes = fs.existsSync(fixesFile) ? readJSON(fixesFile) : [];
  const picks = opt.ids ? Object.fromEntries(String(opt.ids).split(",").map((id) => [id.trim(), {}])) : readPicks(p.dir);
  const ids = Object.keys(picks);
  if (!ids.length) throw new Error("nothing picked: tick clips in candidates.md ([x]) or pass --ids c01,c02");
  const lay = LAYOUTS[opt.layout || (p.width <= p.height ? "full" : "square")];
  if (!lay) throw new Error(`unknown layout ${opt.layout} (have ${Object.keys(LAYOUTS).join(", ")})`);
  const src = path.join(p.dir, p.source), wav = path.join(p.dir, "work/audio.wav");
  const allWords = readJSON(path.join(p.dir, "transcript.json")).words;
  const py = python();

  for (const [n, id] of ids.entries()) {
    const c0 = cand.find((c) => c.id === id);
    if (!c0) { console.log(`skip ${id}: not in candidates.json`); continue; }
    const c = { ...c0, ...picks[id] };
    const lookName = !opt.template ? "clean" : opt.template === "tone" ? TONE_LOOK[c.tone] || "clean" : opt.template;
    if (!LOOKS[lookName]) throw new Error(`unknown template ${lookName} (have ${Object.keys(LOOKS).join(", ")}, tone)`);
    const look = LOOKS[lookName](n);
    const a = c.start, b = c.end, D = b - a;
    const reelId = `${id}-${c.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24)}${lookName === "clean" ? "" : "-" + lookName}`;

    // 1. word timings for captions: re-transcribe just this clip (tighter than the long-file pass) + silence fix
    let words;
    if (opt.fast) words = allWords.filter((w) => w.t >= a - 0.05 && w.t < b).map((w) => ({ ...w, t: w.t - a, e: w.e - a }));
    else {
      // cached per clip range, so building the same pick in a second look doesn't re-run whisper
      const wb = path.join(p.dir, `work/${id}_${a.toFixed(2)}-${b.toFixed(2)}`), cw = wb + ".wav";
      if (!fs.existsSync(wb + ".json")) {
        run("ffmpeg", ["-v", "error", "-y", "-ss", String(a), "-to", String(b), "-i", wav, "-c:a", "pcm_s16le", cw]);
        transcribe(cw, wb, { model: p.model, lang: p.lang });
      }
      words = readJSON(wb + ".json").transcription.map((s) => ({ w: s.text.trim(), t: s.offsets.from / 1000, e: s.offsets.to / 1000 })).filter((x) => x.w);
      if (fs.existsSync(cw)) fixDrift(words, silences(cw));
    }
    words = words.filter((w) => w.t < D).map((w) => ({ ...w, t: Math.max(0, w.t) }));
    words = applyFixes(words, fixes);
    const capHi = words2(c.caption_keywords);
    const caps = opt.nocaps ? [] : chunkCaptions(words.filter((x) => x.w.length <= 18 && !/(.{2,4})\1{3,}/.test(x.w)), D, capHi);

    // 2. camera shots inside the clip (ffmpeg scene cuts), each with a face-centred crop
    let segs;
    if (p.width > p.height) {
      const log = ffmpegLog(["-ss", String(a), "-t", String(D), "-i", src, "-an", "-vf", "scale=480:-2,select='gt(scene,0.3)',showinfo", "-f", "null", "-"]);
      const cuts = [...log.matchAll(/pts_time:([\d.]+)/g)].map((m) => +(+m[1]).toFixed(2));
      const shots = JSON.parse(run(py, [path.join(ENGINE, "shots.py"), src, String(a), String(b), cuts.join(" ")]));
      segs = shots.map(([i, o, x]) => ({ src: "ep", in: i, out: o, x, zoom: lay.zoom, y: lay.y, soft: true })).filter((s) => s.out - s.in > 0.1);
      // re-aim each shot with YuNet (finds small faces in wide shots that the Haar cascade misses); keeps the old x if it sees none
      for (const s of segs) {
        try {
          const r = JSON.parse(run(py, [path.join(ENGINE, "facex_yunet.py"), src, String(s.in), String(s.out), String(Math.min(0.5, Math.max(0.2, (s.out - s.in) / 8)))]));
          if (r.x != null) s.x = r.x;
        } catch (e) { console.log(`${id}: yunet face x failed (${e.message.split("\n")[0]}), keeping the first guess`); }
      }
    } else segs = [{ src: "ep", in: a, out: b, x: 0.5, zoom: 1, y: 0.5 }];
    segs[0].soft = false;

    const panel = look.panel || !lay.hookStays;
    const spec = {
      id: reelId, title: `${p.kicker || p.slug}: ${c.title}`, ...(p.label ? { label: p.label } : {}),
      ...(lay.layout === "square" ? { layout: "square" } : {}),
      sources: { ep: path.relative(p.dir, src) }, segments: segs, wordCaps: caps,
      hook: { ...(p.kicker ? { kicker: p.kicker } : {}), text: c.on_screen_hook, hi: words2(c.hook_highlight),
        until: lay.hookStays || opt.nocaps ? D + 1 : Math.min(3.2, D), size: panel && lay.hookStays ? 72 : lay.hookSize, ...(panel ? { panel: true } : {}) },
      chips: [], style: { ...BASE, ...lay.style, ...look.style }, capChars: 16,
      clipos: { candidate: id, look: lookName, layout: lay.layout, tone: c.tone, start: a, end: b, score: c.score, hook_formula: c.hook_formula },
    };
    const specFile = path.join(p.dir, "specs", `${reelId}.json`);
    writeJSON(specFile, spec);
    fs.writeFileSync(path.join(p.dir, "work", `${id}.captions.txt`), caps.map((k) => `${k.a.toFixed(2)} ${k.words.join(" ")}`).join("\n") + "\n");
    run(process.execPath, [path.join(ENGINE, "build.mjs"), p.dir, specFile], { stdio: "inherit" });
    patchReel(path.join(p.dir, "reels", reelId), look);
  }
  console.log(`\nnext: clipos render ${slug}   (draft quality, one at a time)`);
}

// Replace whisper mishears (one or more words, punctuation/case ignored) with the right text; "" drops the words.
// The replacement keeps the first word's start time and the last word's end, and the last word's trailing punctuation.
export function applyFixes(words, fixes) {
  const key = (w) => w.toLowerCase().replace(/[^a-z0-9']/g, "");
  let out = words;
  for (const [from, to] of fixes) {
    const pat = from.split(/\s+/).map(key).filter(Boolean);
    const res = [];
    for (let i = 0; i < out.length; i++) {
      if (pat.every((k, j) => out[i + j] && key(out[i + j].w) === k)) {
        const last = out[i + pat.length - 1], punct = (last.w.match(/[.,?!]+$/) || [""])[0];
        if (to) {
          // a multi-word replacement keeps one caption word per word, spread over the span (by length)
          const ws = (to + (/[.,?!]$/.test(to) ? "" : punct)).split(/\s+/), t0 = out[i].t, span = last.e - t0;
          const lens = ws.map((w) => w.length + 1), tot = lens.reduce((a, b) => a + b, 0);
          let acc = 0;
          ws.forEach((w, j) => { const t = t0 + (span * acc) / tot; acc += lens[j]; res.push({ ...out[i], w, t: +t.toFixed(3), e: +(t0 + (span * acc) / tot).toFixed(3) }); });
        }
        i += pat.length - 1;
      } else res.push(out[i]);
    }
    out = res;
  }
  return out;
}

// Look-specific touches engine/build.mjs has no option for, applied to its output.
function patchReel(dir, look) {
  const f = path.join(dir, "index.html");
  let html = fs.readFileSync(f, "utf8");
  if (look.css) html = html.replace("</style>", `      /* clipos look */\n      ${look.css}\n    </style>`);
  if (look.sfxVol) html = html.replace(/(<audio id="sx[^"]*"[^>]*data-volume=")[\d.]+/g, `$1${look.sfxVol}`);
  fs.writeFileSync(f, html);
  if (look.grade) {
    const base = path.join(dir, "base.mp4"), tmp = path.join(dir, "base.graded.mp4");
    run("ffmpeg", ["-v", "error", "-y", "-i", base, "-vf", look.grade, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-g", "30", "-c:a", "copy", "-movflags", "+faststart", tmp]);
    fs.renameSync(tmp, base);
  }
}

// max 3 words / 16 chars per caption; break on punctuation or a pause
export function chunkCaptions(words, D, hi) {
  const caps = []; let cur = [];
  const flush = (end) => { if (cur.length) caps.push({ a: cur[0].t, b: end, words: cur.map((x) => x.w), wt: cur.map((x) => x.t), hi }); cur = []; };
  words.forEach((x, i) => {
    const nx = words[i + 1];
    cur.push(x);
    const len = cur.map((y) => y.w).join(" ").length;
    const gap = nx ? nx.t - x.e : 9;
    if (!nx || cur.length >= 3 || len >= 16 || (/[.?!,]$/.test(x.w) && len > 4) || (gap > 0.6 && cur.length >= 2))
      flush(nx ? Math.min(nx.t, x.t + Math.max(0.5, x.e - x.t) + 0.5) : D);
  });
  return caps;
}
