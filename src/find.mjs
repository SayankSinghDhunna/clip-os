// find: Claude reads the transcript and returns candidate clips -> candidates.json + candidates.md (tick to pick)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fmt, loadEnv, loadProject, readJSON, writeJSON } from "./lib.mjs";

const FORMULAS = ["contrarian", "number-or-stat", "question", "story-open", "mistake-or-warning", "how-to", "bold-claim", "insider-secret", "prediction", "emotional", "relatable-pain"];
// tone picks the look when you build with --template tone (serious/story -> mono, opinion -> quote, else clean)
const TONES = ["serious", "opinion", "screen-demo", "hype", "story"];

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["clips"],
  properties: {
    clips: {
      type: "array",
      items: {
        type: "object", additionalProperties: false,
        required: ["start", "end", "title", "hook_line", "on_screen_hook", "hook_highlight", "why_standalone", "score", "hook_formula", "tone", "caption_keywords"],
        properties: {
          start: { type: "number", description: "clip start in seconds; the [time] of the transcript line it opens on" },
          end: { type: "number", description: "clip end in seconds; end of the last line's sentence" },
          title: { type: "string", description: "2-5 word working title" },
          hook_line: { type: "string", description: "the spoken words the clip opens with, quoted from the transcript" },
          on_screen_hook: { type: "string", description: "hook card text, max 8 words, in the speaker's language" },
          hook_highlight: { type: "array", items: { type: "string" }, description: "1-2 words from on_screen_hook to colour" },
          why_standalone: { type: "string", description: "one sentence: why a stranger scrolling gets it with no context" },
          score: { type: "integer", description: "1-10 chance this beats the page's median views" },
          hook_formula: { type: "string", enum: FORMULAS },
          tone: { type: "string", enum: TONES, description: "overall feel; picks the look with --template tone" },
          caption_keywords: { type: "array", items: { type: "string" }, description: "5-10 single words spoken in the clip to highlight in captions" },
        },
      },
    },
  },
};

const SYSTEM = `You are the moment finder for a short-form clipping studio. You read a long-form video transcript and pick the moments most likely to perform as standalone 9:16 Reels/Shorts.

A good clip:
- opens on its strongest line (a claim, number, question or story start), not on "so", "and", "yeah" or a host's setup that needs context;
- makes sense to a stranger with no context from the rest of the video;
- has a payoff (answer, punchline, number, turn) before it ends, and ends on a complete sentence;
- is 20-75 seconds long (sweet spot 30-55). In a short video (under 5 minutes) clips of 12-40 seconds are fine.

Rules: use only times that appear in the transcript; clips must not overlap; quote the hook line exactly as transcribed; score honestly (most clips are 5-7; give 9-10 only to moments you would bet on). Return the requested number of clips, best first (fewer is fine if the video is short).`;

// how many to ask for: ~1 per 90 s, 15-30 for a long video, never more than the video can hold
export function howMany(duration, n) {
  if (n) return Math.min(45, Math.max(1, +n));
  return Math.max(2, Math.min(30, Math.max(15, Math.round(duration / 90)), Math.floor(duration / 25)));
}

export async function find(slug, opt) {
  if (!slug) throw new Error("usage: clipos find <slug> [--n 20] [--model sonnet] [--engine subscription|api]");
  const p = loadProject(slug);
  const engine = opt.engine || process.env.CLIPOS_ENGINE || "subscription";
  const n = howMany(p.duration, opt.n);
  const tx = fs.readFileSync(path.join(p.dir, "transcript.txt"), "utf8");
  // optional pages.json [{id, name, angle}]: tag each clip with the page/channel it fits (one episode -> several pages)
  const pagesFile = path.join(p.dir, "pages.json");
  const pages = fs.existsSync(pagesFile) ? readJSON(pagesFile) : null;
  const schema = pages ? withPages(SCHEMA, pages) : SCHEMA;
  const words = readJSON(path.join(p.dir, "transcript.json")).words;
  const prompt = `Video: ${p.kicker || p.slug} (${fmt(p.duration)} long, transcribed by whisper so expect small errors; lines are "[start seconds] text").\n\n<transcript>\n${tx}</transcript>\n\nFind the ${n} best clips.${pages ? `\n\nThe clips go to ${pages.length} separate pages, each with its own angle. Tag every clip with the one page it fits best, and spread the picks so each page gets roughly ${Math.round(n / pages.length)}. Write the on_screen_hook for that page's audience.\n${pages.map((g) => `- ${g.id} (${g.name}): ${g.angle}`).join("\n")}` : ""}`;
  const t0 = Date.now();
  const r = engine === "api" ? await viaApi(prompt, opt, schema) : viaSubscription(prompt, opt, schema);
  console.log(`(${r.via}, ${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  // snap to word boundaries: start on the first word at/after start-0.3s, end just after the last word before end+0.3s
  const clips = r.clips.map((c, i) => {
    const first = words.find((w) => w.t >= c.start - 0.3) || words[0];
    const lastIdx = words.findLastIndex((w) => w.t < c.end + 0.3);
    const last = words[Math.max(0, lastIdx)];
    const start = Math.max(0, first.t - 0.12), end = Math.min(p.duration, last.e + 0.35);
    return { id: "c" + String(i + 1).padStart(2, "0"), ...c, start: +start.toFixed(2), end: +end.toFixed(2), length: +(end - start).toFixed(1) };
  }).filter((c) => c.length >= 8);
  // the model sometimes nests a short clip inside a longer one: flag real overlaps (>1.5 s, not edge padding)
  clips.forEach((c) => { const o = clips.filter((d) => d !== c && Math.min(c.end, d.end) - Math.max(c.start, d.start) > 1.5).map((d) => d.id); if (o.length) c.overlaps = o; });

  writeJSON(path.join(p.dir, "candidates.json"), { model: r.model, via: r.via, created: new Date().toISOString(), seconds: +((Date.now() - t0) / 1000).toFixed(1), usage: r.usage, clips });
  fs.writeFileSync(path.join(p.dir, "candidates.md"), md(p, clips, pages));
  fs.appendFileSync(path.join(p.dir, "find.log"), `${new Date().toISOString()} ${r.via} ${r.model} in=${r.usage.input_tokens} out=${r.usage.output_tokens} clips=${clips.length}\n`);
  console.log(`${clips.length} candidates -> ${path.join(p.dir, "candidates.md")}`);
  for (const c of clips) console.log(`  ${c.id}  ${c.score}/10  ${fmt(c.start)}–${fmt(c.end)} (${c.length}s)  ${c.title}  · "${c.on_screen_hook}"${c.overlaps ? `  (overlaps ${c.overlaps.join(", ")})` : ""}`);
  console.log(`\nnext: tick picks ([x]) in candidates.md (or pass --ids), then: clipos build ${slug}`);
}

// Default: Claude Code headless (`claude -p`) on your Claude subscription. No API key, no per-call bill
// (it counts toward your plan's usage limits). Any API key is removed from the child's env so it can't bill the API instead.
function viaSubscription(prompt, opt, schema = SCHEMA, system = SYSTEM) {
  const model = opt.model || "sonnet";
  console.log(`asking Claude (${model}, your Claude subscription via claude -p) for candidates…`);
  const env = { ...process.env }; delete env.ANTHROPIC_API_KEY; delete env.ANTHROPIC_AUTH_TOKEN;
  const res = spawnSync("claude", ["-p", "--model", model, "--system-prompt", system, "--tools", "", "--strict-mcp-config", "--setting-sources", "",
    "--no-session-persistence", "--output-format", "json", "--json-schema", JSON.stringify(schema)],
    { input: prompt, env, cwd: os.tmpdir(), maxBuffer: 1 << 26, encoding: "utf8" });
  if (res.error) throw new Error(`could not run claude: ${res.error.message} (is Claude Code installed and logged in? or use --engine api)`);
  let out; try { out = JSON.parse(res.stdout); } catch { throw new Error(`claude -p failed: ${(res.stderr || res.stdout).slice(0, 500)}`); }
  if (out.is_error || !out.structured_output) throw new Error(`claude -p: ${out.subtype} ${String(out.result || out.api_error_status || "").slice(0, 300)}`);
  const m = Object.keys(out.modelUsage || {})[0] || model;
  return { clips: out.structured_output.clips, model: m, via: "claude subscription (claude -p)",
    usage: { input_tokens: (out.usage.input_tokens || 0) + (out.usage.cache_creation_input_tokens || 0) + (out.usage.cache_read_input_tokens || 0), output_tokens: out.usage.output_tokens } };
}

// Optional: the Anthropic API (`--engine api`), billed per token. Needs ANTHROPIC_API_KEY in your env or ~/clipos/.env.
async function viaApi(prompt, opt, schema = SCHEMA, system = SYSTEM) {
  loadEnv();
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("--engine api needs ANTHROPIC_API_KEY (in your shell, or in ~/clipos/.env; see .env.example)");
  let Anthropic;
  try { ({ default: Anthropic } = await import("@anthropic-ai/sdk")); } catch { throw new Error("--engine api needs the SDK: run npm install in the Clip OS folder"); }
  const model = opt.model && opt.model.startsWith("claude-") ? opt.model : process.env.CLIPOS_MODEL || "claude-sonnet-5-5";
  console.log(`asking ${model} via the API…`);
  const client = new Anthropic();
  const req = { model, max_tokens: 32000, system,
    output_config: { effort: "high", format: { type: "json_schema", schema } }, messages: [{ role: "user", content: prompt }] };
  let msg;
  try {
    // server-side fallback: if the model declines, the API reruns the request on a fallback model
    msg = await client.beta.messages.stream({ ...req, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }).finalMessage();
  } catch (e) {
    if (!(e instanceof Anthropic.BadRequestError)) throw e;
    msg = await client.messages.stream(req).finalMessage();
  }
  if (msg.stop_reason === "refusal") throw new Error("model declined this transcript");
  if (msg.stop_reason === "max_tokens") throw new Error("hit max_tokens; try a smaller --n");
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return { clips: JSON.parse(text).clips, model: msg.model, via: "anthropic api", usage: msg.usage };
}

function withPages(base, pages) {
  const s = structuredClone(base), item = s.properties.clips.items;
  item.required.push("page");
  item.properties.page = { type: "string", enum: pages.map((g) => g.id), description: "the page this clip goes to" };
  return s;
}

function md(p, clips, pages) {
  const row = (c) => `- [ ] **${c.id}** · ${c.score}/10 · ${c.hook_formula} · ${c.tone} · ${fmt(c.start)}–${fmt(c.end)} (${c.length}s) · ${c.title}${c.overlaps ? ` · overlaps ${c.overlaps.join(", ")}` : ""}
  - Hook card: "${c.on_screen_hook}"
  - Opens: "${c.hook_line}"
  - Why it stands alone: ${c.why_standalone}`;
  const rows = pages
    ? pages.map((g) => `## Page ${g.id} · ${g.name}\n_${g.angle}_\n\n${clips.filter((c) => c.page === g.id).map(row).join("\n") || "(none)"}`).join("\n\n")
    : clips.map(row).join("\n");
  return `# Candidates · ${p.slug}

Source: ${path.basename(p.input)}${p.label ? `\nLabel: ${p.label}` : ""}

Tick the clips to make: change \`- [ ]\` to \`- [x]\`. You can edit the hook card text in quotes before building.
Then run \`clipos build ${p.slug}\`.

${rows}
`;
}

// ticked ids + any edited hook-card text from candidates.md
export function readPicks(dir) {
  const f = path.join(dir, "candidates.md");
  if (!fs.existsSync(f)) return {};
  const picks = {}; let cur = null;
  for (const l of fs.readFileSync(f, "utf8").split("\n")) {
    const m = l.match(/^- \[([ xX])\] \*\*(c\d+)\*\*/);
    if (m) { cur = m[1] !== " " ? m[2] : null; if (cur) picks[cur] = {}; continue; }
    const h = l.match(/^\s+- Hook card: "(.*)"\s*$/);
    if (h && cur) picks[cur].on_screen_hook = h[1];
  }
  return picks;
}
