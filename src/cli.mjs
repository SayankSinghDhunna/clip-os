#!/usr/bin/env node
// Clip OS: one long video in, captioned 9:16 reels out.  ingest -> find -> pick -> build -> render
import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT, parseArgs, python } from "./lib.mjs";

const HELP = `Clip OS · one long video in, captioned 9:16 reels out.

  clipos doctor                                   check ffmpeg, whisper.cpp, Python packages, Claude Code
  clipos ingest <video file> [--slug s] [--from sec --to sec] [--model small] [--lang en|hi]
                [--kicker "Guest on Show"] [--label "..."] [--copy]
  clipos find   <slug> [--n 20] [--model sonnet] [--engine subscription|api]
                Claude reads the transcript -> candidates.md (tick the ones you want)
  clipos build  <slug> [--ids c01,c04] [--template clean|mono|quote|tone] [--layout square|full] [--fast]
  clipos render <slug> [--ids c01,c04] [--quality draft|standard|high]     one render at a time
  clipos status [slug]                            list projects, or one project's picks and renders
  clipos hinglish segs <slug> <cid>               Roman-script Hinglish captions (see README)
  clipos hinglish write <slug> <cid> <file.txt>

Projects live in $CLIPOS_HOME (default ~/clipos). Only clip video you have the rights to.`;

const [cmd, ...rest] = process.argv.slice(2);
const { pos, opt } = parseArgs(rest);
const steps = {
  doctor: () => import("./doctor.mjs").then((m) => m.doctor(opt)),
  ingest: () => import("./ingest.mjs").then((m) => m.ingest(pos[0], opt)),
  find: () => import("./find.mjs").then((m) => m.find(pos[0], opt)),
  build: () => import("./build.mjs").then((m) => m.build(pos[0], opt)),
  render: () => import("./render.mjs").then((m) => m.render(pos[0], opt)),
  status: () => import("./render.mjs").then((m) => m.status(pos[0])),
  hinglish: async () => { const r = spawnSync(python(), [path.join(ROOT, "tools/hinglish.py"), ...rest], { stdio: "inherit" }); process.exit(r.status ?? 1); },
};
if (!steps[cmd]) { console.log(HELP); process.exit(cmd && !["help", "--help", "-h"].includes(cmd) ? 1 : 0); }
steps[cmd]().catch((e) => { console.error("error:", e.message); process.exit(1); });
