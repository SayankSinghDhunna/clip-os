// Shared paths and helpers for every Clip OS step.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ROOT = the Clip OS install (code, engine, sfx). Your projects live in HOME, never inside the install.
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ENGINE = path.join(ROOT, "engine");
const home = os.homedir();
export const HOME = path.resolve(process.env.CLIPOS_HOME || path.join(home, "clipos"));
export const CACHE = path.resolve(process.env.CLIPOS_CACHE || path.join(home, ".cache", "clipos"));
export const HYPERFRAMES = process.env.CLIPOS_HYPERFRAMES || "hyperframes@0.6.97";

// Python with OpenCV (cv2) for the face crop: $CLIPOS_PYTHON, then the venv install.sh makes, then python3.
export function python() {
  const c = [process.env.CLIPOS_PYTHON, path.join(CACHE, "venv/bin/python"), path.join(CACHE, "venv/Scripts/python.exe")].filter(Boolean);
  return c.find((f) => fs.existsSync(f)) || "python3";
}

// whisper.cpp models (ggml-*.bin): $CLIPOS_WHISPER_MODELS, then ~/.cache/clipos/models, then other common caches.
export const MODEL_DIRS = [process.env.CLIPOS_WHISPER_MODELS, path.join(CACHE, "models"),
  path.join(home, ".cache/whisper.cpp"), path.join(home, ".cache/hyperframes/whisper/models")].filter(Boolean);

export const projDir = (slug) => path.join(HOME, "projects", slug);
export const readJSON = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
export const writeJSON = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + "\n");

export function loadProject(slug) {
  const dir = projDir(slug), f = path.join(dir, "project.json");
  if (!fs.existsSync(f)) throw new Error(`no project "${slug}" (run ingest first)`);
  return { dir, ...readJSON(f) };
}
export const saveProject = (p) => { const { dir, ...rest } = p; writeJSON(path.join(dir, "project.json"), rest); };

export const run = (cmd, args, opts = {}) => (execFileSync(cmd, args, { maxBuffer: 1 << 28, ...opts }) ?? "").toString();
// ffmpeg writes its filter logs (silencedetect, showinfo) to stderr
export function ffmpegLog(args) {
  return spawnSync("ffmpeg", ["-hide_banner", "-nostats", ...args], { stdio: ["ignore", "ignore", "pipe"], maxBuffer: 1 << 28 }).stderr.toString();
}
// width/height as displayed: phone videos store landscape pixels plus a ±90° rotation
export function probe(f) {
  const o = JSON.parse(run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height:stream_side_data=rotation:stream_tags=rotate", "-of", "json", f]));
  const v = o.streams.find((s) => s.codec_type === "video");
  const rot = Math.abs(+(v?.side_data_list?.find((d) => d.rotation != null)?.rotation ?? v?.tags?.rotate ?? 0)) % 180;
  return { duration: +o.format.duration, w: rot === 90 ? v?.height : v?.width, h: rot === 90 ? v?.width : v?.height };
}

export const slugify = (s) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "video";
export const fmt = (t) => { const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = (t % 60).toFixed(1).padStart(4, "0"); return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${s}`; };

// tiny argv parser: positional args + --key value / --flag
export function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) { const k = a.slice(2), n = argv[i + 1]; if (n === undefined || n.startsWith("--")) opt[k] = true; else { opt[k] = n; i++; } }
    else pos.push(a);
  }
  return { pos, opt };
}

// ---- audio analysis shared by ingest (whole video) and build (per clip)

export function silences(wav, noise = "-30dB", d = 0.3) {
  const log = ffmpegLog(["-i", wav, "-af", `silencedetect=noise=${noise}:d=${d}`, "-f", "null", "-"]);
  const out = []; let s = null;
  for (const l of log.split("\n")) {
    const a = l.match(/silence_start: ([\d.]+)/), b = l.match(/silence_end: ([\d.]+)/);
    if (a) s = +a[1];
    if (b && s !== null) { out.push([+s.toFixed(3), +(+b[1]).toFixed(3)]); s = null; }
  }
  return out;
}

export function whisperModel(name) {
  for (const d of MODEL_DIRS) { const f = path.join(d, `ggml-${name}.bin`); if (fs.existsSync(f)) return f; }
  throw new Error(`whisper model ggml-${name}.bin not found in ${MODEL_DIRS.join(", ")}. Run: ./install.sh --model ${name}`);
}

// whisper.cpp with one word per segment; returns [{w, t, e}] in seconds
export function transcribe(wav, outBase, { model = "small", lang = "en", reuse = false } = {}) {
  if (!(reuse && fs.existsSync(outBase + ".json"))) run("whisper-cli", ["-m", whisperModel(model), "-f", wav, "-l", lang, "-ml", "1", "-sow", "-oj", "-of", outBase, "-t", String(Math.max(2, os.cpus().length - 2)), "-np", ...(lang === "en" ? [] : ["-mc", "0"])], { stdio: ["ignore", "ignore", "pipe"] });
  const j = readJSON(outBase + ".json");
  return j.transcription.map((s) => ({ w: s.text.trim(), t: s.offsets.from / 1000, e: s.offsets.to / 1000 })).filter((x) => x.w);
}

// Whisper drifts ~1s across pauses: a word that starts inside a detected silence really starts when it ends.
export function fixDrift(words, sil) {
  let fixed = 0;
  words.forEach((x) => {
    const s = sil.find(([a, b]) => x.t >= a - 0.02 && x.t < b - 0.05);
    if (s) { x.t = s[1]; if (x.e < x.t) x.e = x.t + 0.2; fixed++; }
  });
  for (let i = 1; i < words.length; i++) words[i].t = Math.max(words[i].t, words[i - 1].t + 0.04);
  return fixed;
}

// optional .env for --engine api: $CLIPOS_HOME/.env (yours), else the install folder's .env
export function loadEnv() {
  for (const f of [path.join(HOME, ".env"), path.join(ROOT, ".env")]) if (fs.existsSync(f)) { process.loadEnvFile(f); return f; }
  return null;
}
