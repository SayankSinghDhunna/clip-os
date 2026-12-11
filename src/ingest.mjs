// ingest: a local video file -> <CLIPOS_HOME>/projects/<slug>/ with source, 16 kHz audio, silences and a word-level transcript.
// Local files only. Clip only video you have the rights to (your own, or a client's who asked you to).
import fs from "node:fs";
import path from "node:path";
import { ROOT, fixDrift, fmt, probe, projDir, run, saveProject, silences, slugify, transcribe, writeJSON } from "./lib.mjs";

export async function ingest(input, opt) {
  if (!input) throw new Error("usage: clipos ingest <video file> [--slug name] [--from s --to s] [--model small] [--lang en] [--kicker \"Guest on Show\"] [--copy]");
  if (/^[a-z]+:\/\//i.test(input)) throw new Error("Clip OS takes local files only. Download the video you have rights to first, then pass the file.");
  const abs = path.resolve(input.replace(/^~(?=\/)/, process.env.HOME || ""));
  if (!fs.existsSync(abs)) throw new Error(`no file ${abs}`);
  const slug = opt.slug || slugify(path.parse(abs).name);
  const dir = projDir(slug);
  for (const d of ["source", "work", "specs", "reels", "renders", "assets"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  for (const a of ["whoosh.wav", "pop.wav"]) fs.copyFileSync(path.join(ROOT, "assets/sfx", a), path.join(dir, "assets", a));

  // 1. source video: symlinked by default (sources are big), --copy to copy it
  let src = path.join(dir, "source/original" + path.extname(abs).toLowerCase());
  fs.rmSync(src, { force: true });
  if (opt.copy) fs.copyFileSync(abs, src); else fs.symlinkSync(abs, src);

  // HDR phone video (HLG/PQ) -> SDR BT.709 once here, or the renderer takes an HDR path that drops the overlays.
  // An optional excerpt (--from/--to) is cut in the same pass, re-encoded so cuts are frame-accurate.
  const hdr = isHdr(src);
  if (opt.from || opt.to || hdr) {
    const cut = path.join(dir, "source/source.mp4");
    const want = (opt.to ? +opt.to : probe(src).duration) - (+opt.from || 0);
    let have = 0; try { have = probe(cut).duration; } catch {}
    if (Math.abs(have - want) < 1) console.log(`reusing ${path.relative(dir, cut)}`);
    else {
      console.log(`${hdr ? "converting HDR to SDR" : "cutting"}${opt.from || opt.to ? ` ${opt.from || 0}s → ${opt.to || "end"}` : ""}…`);
      run("ffmpeg", ["-v", "error", "-y", "-ss", String(opt.from || 0), ...(opt.to ? ["-to", String(opt.to)] : []), "-i", src,
        ...(hdr ? ["-vf", "colorspace=all=bt709:iall=bt2020:itrc=bt2020-10:fast=1:format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709"] : []),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-g", "30",
        "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
        "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", cut], { stdio: "inherit" });
    }
    src = cut;
  }
  const info = probe(src);
  console.log(`source: ${path.basename(abs)} · ${fmt(info.duration)} · ${info.w}x${info.h}`);

  // 2. audio + silences
  const wav = path.join(dir, "work/audio.wav");
  run("ffmpeg", ["-v", "error", "-y", "-i", src, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav]);
  const sil = silences(wav);
  writeJSON(path.join(dir, "silences.json"), sil);
  console.log(`silences: ${sil.length}`);

  // 3. transcript (whole video; build re-transcribes each pick for tighter caption timing)
  const model = opt.model || "small", lang = opt.lang || "en";
  console.log(`transcribing with whisper ${model} (${lang})… roughly 1 min per 10 min of audio on a laptop`);
  const t0 = Date.now();
  const words = transcribe(wav, path.join(dir, "work/whisper"), { model, lang, reuse: !opt.retranscribe });
  const fixed = fixDrift(words, sil);
  writeJSON(path.join(dir, "transcript.json"), { model, lang, words });
  fs.writeFileSync(path.join(dir, "transcript.txt"), lines(words).map((l) => `[${l.t.toFixed(1)}] ${l.text}`).join("\n") + "\n");
  console.log(`transcript: ${words.length} words (${fixed} start times moved to silence ends) in ${((Date.now() - t0) / 1000).toFixed(0)}s`);

  saveProject({ dir, slug, input: abs, source: path.relative(dir, src), duration: info.duration, width: info.w, height: info.h,
    model, lang, kicker: opt.kicker || "", label: opt.label || "", created: new Date().toISOString().slice(0, 10) });
  console.log(`\nproject: ${dir}\nnext: clipos find ${slug}`);
}

function isHdr(f) {
  const o = run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=color_transfer,color_primaries", "-of", "csv=p=0", f]);
  return /arib-std-b67|smpte2084|bt2020/.test(o);
}

// group words into readable lines (sentence end, a pause, or ~22 words) with a start time each
export function lines(words) {
  const out = []; let cur = [];
  words.forEach((x, i) => {
    cur.push(x);
    const nx = words[i + 1];
    if (!nx || (/[.?!]$/.test(x.w) && cur.length > 5) || (nx && nx.t - x.e > 0.7) || cur.length >= 22) {
      out.push({ t: cur[0].t, e: x.e, text: cur.map((y) => y.w).join(" ") }); cur = [];
    }
  });
  return out;
}
