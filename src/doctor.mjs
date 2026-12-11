// doctor: names exactly what is missing, and how to get it
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CACHE, HOME, MODEL_DIRS, ROOT, python } from "./lib.mjs";

const mac = os.platform() === "darwin";
const has = (cmd, args = ["--version"]) => { const r = spawnSync(cmd, args, { encoding: "utf8" }); return r.error ? null : (r.stdout + r.stderr).trim().split("\n")[0]; };

export function checks() {
  const out = [];
  const add = (name, ok, detail, fix, optional = false) => out.push({ name, ok: !!ok, detail, fix, optional });

  const nodeMajor = +process.versions.node.split(".")[0];
  add("Node.js 20+", nodeMajor >= 20, `v${process.versions.node}`, mac ? "brew install node" : "install Node 20+ from https://nodejs.org");

  const ff = has("ffmpeg", ["-version"]), fp = has("ffprobe", ["-version"]);
  add("ffmpeg + ffprobe", ff && fp, ff ? ff.split(" ").slice(0, 3).join(" ") : "not found", mac ? "brew install ffmpeg" : "sudo apt install ffmpeg");

  const wc = has("whisper-cli", ["-h"]);
  add("whisper.cpp (whisper-cli)", wc, wc ? "found" : "not found", mac ? "brew install whisper-cpp" : "build whisper.cpp (https://github.com/ggml-org/whisper.cpp) and put whisper-cli on your PATH");

  const models = MODEL_DIRS.flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => /^ggml-.*\.bin$/.test(f)).map((f) => path.join(d, f)) : []));
  const multi = models.filter((f) => !/\.en\.bin$/.test(f));
  add("Whisper model (ggml-small.bin or larger)", multi.length, multi.length ? multi.map((f) => path.basename(f)).join(", ") : models.length ? "only English-only models found" : `none in ${MODEL_DIRS.join(", ")}`,
    "./install.sh --model small   (466 MB; add --model medium for Hindi/Hinglish)");

  const py = python();
  const pv = has(py, ["--version"]);
  add("Python 3.9+", pv && !/Python 2/.test(pv), pv || "not found", mac ? "brew install python" : "sudo apt install python3 python3-venv");
  const cv = pv ? spawnSync(py, ["-c", "import cv2, numpy; print(cv2.__version__)"], { encoding: "utf8" }) : { status: 1 };
  add("Python packages (opencv, numpy)", cv.status === 0, cv.status === 0 ? `opencv ${cv.stdout.trim()} in ${py}` : `missing in ${py}`, `./install.sh   (makes a venv in ${path.join(CACHE, "venv")} from requirements.txt)`);

  add("YuNet face model", fs.existsSync(path.join(ROOT, "models/face_detection_yunet_2023mar.onnx")), "models/face_detection_yunet_2023mar.onnx", "re-clone the repo (the file ships with it)");

  const npx = has("npx", ["--version"]);
  add("npx (runs HyperFrames for render)", npx, npx ? `npx ${npx}` : "not found", "comes with Node.js");

  const cl = has("claude", ["--version"]);
  add("Claude Code (for find, on your subscription)", cl, cl || "not found", "npm install -g @anthropic-ai/claude-code, then run claude once and log in", !!process.env.ANTHROPIC_API_KEY);

  const sdk = fs.existsSync(path.join(ROOT, "node_modules/@anthropic-ai/sdk"));
  add("Anthropic SDK (only for --engine api)", sdk, sdk ? "installed" : "not installed", "npm install   (in the Clip OS folder)", true);

  const ram = os.totalmem() / 2 ** 30;
  add("Memory", ram >= 7.5, `${ram.toFixed(0)} GB (8 GB is enough; renders run one at a time)`, "close other apps while rendering", true);
  return out;
}

export async function doctor() {
  const res = checks();
  console.log(`Clip OS doctor  ·  install: ${ROOT}  ·  projects: ${HOME}\n`);
  for (const c of res) console.log(`${c.ok ? "✓" : c.optional ? "–" : "✗"} ${c.name.padEnd(46)} ${c.detail}${c.ok ? "" : `\n    fix: ${c.fix}`}`);
  const missing = res.filter((c) => !c.ok && !c.optional);
  console.log(missing.length ? `\n${missing.length} missing: ${missing.map((c) => c.name).join("; ")}` : "\nAll set. Try: clipos ingest <your video file>");
  if (missing.length) process.exitCode = 1;
}
