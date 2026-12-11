// render: built reels -> renders/<id>_<quality>.mp4 via engine/render-queue.sh (strictly one at a time)
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ENGINE, HOME, HYPERFRAMES, loadProject, readJSON } from "./lib.mjs";
import { readPicks } from "./find.mjs";

// Rendering is memory-hungry: never start one while any other HyperFrames render is running (8 GB laptops)
function renderRunning() {
  try { return execFileSync("pgrep", ["-fl", "hyperframes.*render"]).toString().split("\n").filter((l) => l && !l.includes("pgrep")); }
  catch { return []; }
}

const reelIds = (p, opt) => {
  const all = fs.readdirSync(path.join(p.dir, "reels")).filter((d) => fs.existsSync(path.join(p.dir, "reels", d, "index.html"))).sort();
  if (!opt.ids) return all;
  const want = String(opt.ids).split(",").map((s) => s.trim());
  // "c03" means every reel of that pick; a full reel id means just that one
  return all.filter((r) => want.some((w) => r === w || (/^c\d+$/.test(w) && r.startsWith(w + "-"))));
};

export async function render(slug, opt) {
  if (!slug) throw new Error("usage: clipos render <slug> [--ids c01,c04] [--quality draft|standard|high]");
  const p = loadProject(slug);
  const q = opt.quality || "draft";
  const ids = reelIds(p, opt);
  if (!ids.length) throw new Error("no built reels: run clipos build first");
  const busy = renderRunning();
  if (busy.length) throw new Error(`another render is running, wait for it (one at a time):\n${busy.join("\n")}`);
  console.log(`rendering ${ids.length} reel(s) at ${q}, one at a time: ${ids.join(", ")}`);
  const r = spawnSync("bash", [path.join(ENGINE, "render-queue.sh"), p.dir, q, ...ids], { stdio: "inherit", env: { ...process.env, CLIPOS_HYPERFRAMES: HYPERFRAMES } });
  if (r.status) process.exit(r.status);
  console.log(`\nrenders in ${path.join(p.dir, "renders")}`);
}

export async function list() {
  const d = path.join(HOME, "projects");
  const all = fs.existsSync(d) ? fs.readdirSync(d).filter((s) => fs.existsSync(path.join(d, s, "project.json"))) : [];
  if (!all.length) return console.log(`no projects yet in ${d}. Start with: clipos ingest <video file>`);
  for (const s of all) { const p = loadProject(s); console.log(`${s} · ${(p.duration / 60).toFixed(1)} min · ${path.basename(p.input)}`); }
}

export async function status(slug) {
  if (!slug) return list();
  const p = loadProject(slug);
  const has = (f) => fs.existsSync(path.join(p.dir, f));
  console.log(`${p.slug} · ${path.basename(p.input)} · ${(p.duration / 60).toFixed(1)} min · ${p.dir}`);
  console.log(`transcript: ${has("transcript.json") ? readJSON(path.join(p.dir, "transcript.json")).words.length + " words" : "no"}`);
  if (!has("candidates.json")) return console.log("candidates: none (run clipos find)");
  const cand = readJSON(path.join(p.dir, "candidates.json")).clips, picks = readPicks(p.dir);
  const reels = fs.readdirSync(path.join(p.dir, "reels")), renders = fs.readdirSync(path.join(p.dir, "renders"));
  console.log(`candidates: ${cand.length}, picked: ${Object.keys(picks).length}`);
  for (const c of cand) {
    const built = reels.filter((r) => r.startsWith(c.id + "-"));
    const out = renders.filter((f) => built.some((r) => f.startsWith(r + "_")));
    if (picks[c.id] || built.length) console.log(`  ${c.id} ${c.score}/10 ${c.title} · ${built.length ? built.join(", ") : "not built"}${out.length ? " · " + out.join(", ") : ""}`);
  }
}
