#!/usr/bin/env node
// Clip builder: one JSON spec -> reels/<id>/ (base.mp4 pre-cut to 9:16 + HyperFrames index.html).
// Usage: node build.mjs <project-dir> <spec.json> [--html-only]
// Spec fields (times in seconds):
//   id, title, sources: {key: path relative to project}
//   segments: [{src, in, out, x (0-1 focus, 16:9 sources), zoom, y}]   -- cut list, in output order
//   captions: [{a, b, text, hi:[words]}]   source-time captions (mapped through segments, per src)
//   outCaptions: [{a, b, text, hi}]        output-time captions (e.g. a voice-over)
//   hook: {kicker, text, hi:[words], sub, until}
//   chips: [{at, d, text}]                 output time
//   end: {at (s before end), img, imgPos, line, hi, cta}
//   origVol, vo: {file, vol}, music: none
//   style: {font, accent, ink, cream, brand, deep, capY}
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [proj, specPath, flag] = process.argv.slice(2);
const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
const FPS = 30, W = 1080, H = 1920;
const out = path.join(proj, "reels", spec.id);
fs.mkdirSync(path.join(out, "assets"), { recursive: true });

const st = Object.assign({ font: "Montserrat", accent: "#F2C230", ink: "#16130F", cream: "#F2F0EB",
  brand: "#0B0B0C", deep: "#1F1F22", capY: 1430, capSize: 82 }, spec.style || {});

// ---- probe sources
// displayed size: ffmpeg auto-rotates phone video, so a ±90° rotation swaps width and height
const probe = (f) => {
  const v = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation:stream_tags=rotate", "-of", "json", f]).toString()).streams[0];
  const rot = Math.abs(+(v.side_data_list?.find((d) => d.rotation != null)?.rotation ?? v.tags?.rotate ?? 0)) % 180;
  return rot === 90 ? { w: v.height, h: v.width } : { w: v.width, h: v.height };
};
const srcKeys = [...new Set(spec.segments.map((s) => s.src))];
const srcInfo = Object.fromEntries(srcKeys.map((k) => [k, { file: path.resolve(proj, spec.sources[k]), ...probe(path.resolve(proj, spec.sources[k])) }]));

// ---- frame-snap segments, compute output offsets
let t = 0;
const segs = spec.segments.map((s) => {
  const n = Math.round((s.out - s.in) * FPS);
  const seg = { ...s, out: s.in + n / FPS, d: n / FPS, o: t };
  t += seg.d;
  return seg;
});
const DUR = +t.toFixed(3);

// ---- ffmpeg base.mp4
if (flag !== "--html-only") {
  const inputs = [], fc = [];
  // seek each input to just before its first used second so ffmpeg doesn't decode from the start
  const off = Object.fromEntries(srcKeys.map((k) => [k, Math.max(0, Math.floor(Math.min(...segs.filter((s) => s.src === k).map((s) => s.in))) - 1)]));
  srcKeys.forEach((k) => inputs.push("-ss", String(off[k]), "-i", srcInfo[k].file));
  segs.forEach((s, i) => {
    const si = srcKeys.indexOf(s.src), info = srcInfo[s.src], z = s.zoom || 1;
    const sq = spec.layout === "square";
    let ch = Math.round(info.h / z / 2) * 2, cw = sq ? Math.round((ch * 4) / 5 / 2) * 2 : Math.round((ch * 9) / 16 / 2) * 2;
    if (cw > info.w) { cw = Math.floor(info.w / 2) * 2; ch = Math.round((cw * 16) / 9 / 2) * 2; }
    const fx = s.x ?? 0.5, fy = s.y ?? 0.5;
    const cx = Math.max(0, Math.min(info.w - cw, Math.round(fx * info.w - cw / 2)));
    const cy = Math.max(0, Math.min(info.h - ch, Math.round(fy * info.h - ch / 2)));
    const sp = s.speed || 1, ti = +(s.in - off[s.src]).toFixed(4), to = +(s.out - off[s.src]).toFixed(4);
    fc.push(`[${si}:v]trim=${ti}:${to},setpts=(PTS-STARTPTS)/${sp},crop=${cw}:${ch}:${cx}:${cy},scale=${W}:${sq ? 1350 : H}:flags=lanczos,setsar=1,fps=${FPS}[v${i}]`);
    fc.push(`[${si}:a]atrim=${ti}:${to},asetpts=PTS-STARTPTS${sp !== 1 ? `,atempo=${sp}` : ""},afade=t=in:d=0.03,afade=t=out:st=${Math.max(0, s.d / sp - 0.05)}:d=0.05[a${i}]`);
  });
  fc.push(segs.map((_, i) => `[v${i}][a${i}]`).join("") + `concat=n=${segs.length}:v=1:a=1[v][a]`);
  execFileSync("ffmpeg", ["-v", "error", "-y", ...inputs, "-filter_complex", fc.join(";"), "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-g", "30", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart",
    path.join(out, "base.mp4")], { stdio: "inherit" });
}

// ---- copy assets
const copy = (rel) => { if (!rel) return null; const b = path.basename(rel); fs.copyFileSync(path.resolve(proj, rel), path.join(out, "assets", b)); return "assets/" + b; };
const whoosh = copy("assets/whoosh.wav"), pop = copy("assets/pop.wav");
const logo = spec.end && spec.end.logo !== false ? copy(spec.end.logo || "assets/logo.png") : null;
const endImg = spec.end ? copy(spec.end.img) : null;
const vo = spec.vo ? copy(spec.vo.file) : null;
const cover = spec.cover ? copy(spec.cover.img) : null;

// ---- captions -> output time, chunked
const chunk = (text, a, b, hi) => {
  // balanced split: n groups of roughly equal length, breaking after punctuation when close
  const words = text.split(/\s+/).filter(Boolean), groups = [];
  const maxC = spec.capChars || 18;
  const n = Math.max(1, Math.ceil(text.length / maxC)), target = text.length / n;
  let cur = [];
  words.forEach((w, i) => {
    cur.push(w);
    const len = cur.join(" ").length, left = words.length - i - 1;
    const rest = words.slice(i + 1).join(" ").length;
    const punct = /[.?!,…]$/.test(w) && len >= target * 0.6;
    if (left && rest >= Math.min(8, target * 0.5) && groups.length < n - 1 && (len >= target * 0.9 || punct)) { groups.push(cur); cur = []; }
  });
  if (cur.length) groups.push(cur);
  const total = groups.reduce((n, g) => n + g.join(" ").length, 0);
  let x = a;
  return groups.map((g) => { const d = ((b - a) * g.join(" ").length) / total; const c = { a: x, b: x + d, words: g, hi: hi || [] }; x += d; return c; });
};
let caps = [];
// contiguous segments (same source, back to back, same speed) are one run for caption mapping
const runs = [];
segs.forEach((s) => {
  const r = runs[runs.length - 1];
  if (r && r.src === s.src && Math.abs(r.out - s.in) < 0.05 && (r.speed || 1) === (s.speed || 1)) r.out = s.out;
  else runs.push({ src: s.src, in: s.in, out: s.out, o: s.o, speed: s.speed });
});
(spec.captions || []).forEach((c) => {
  runs.forEach((s) => {
    if (c.src && c.src !== s.src) return;
    const a = Math.max(c.a, s.in), b = Math.min(c.b, s.out);
    if (b - a < 0.3) return;
    // only use a source caption whose spoken part mostly lies inside this segment
    if ((b - a) / (c.b - c.a) < 0.6) return;
    caps.push(...chunk(c.text, s.o + (a - s.in) / (s.speed || 1), s.o + (b - s.in) / (s.speed || 1), c.hi));
  });
});
(spec.outCaptions || []).forEach((c) => caps.push(...chunk(c.text, c.a, c.b, c.hi)));
// pre-chunked captions with real word times: [{a, b, words:[w...], wt:[t...], hi}]
(spec.wordCaps || []).forEach((c) => caps.push({ ...c, hi: c.hi || [] }));
const endAt = spec.end ? DUR - spec.end.at : DUR;
caps = caps.filter((c) => c.a < endAt - 0.2).map((c) => ({ ...c, b: Math.min(c.b, endAt) })).sort((p, q) => p.a - q.a);
// no overlaps
for (let i = 0; i < caps.length - 1; i++) caps[i].b = Math.min(caps[i].b, caps[i + 1].a);
const hookUntil = spec.hook ? spec.hook.until : 0;

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const isHi = (w, hi) => hi.some((h) => w.toLowerCase().replace(/[^a-z0-9%+~<]/g, "") === h.toLowerCase());
const wordsHtml = (text, hi = []) => text.split(/\s+/).map((w) => `<span class="w${isHi(w, hi) ? " hi" : ""}">${esc(w)}</span>`).join(" ");

const cuts = segs.slice(1).filter((s) => !s.soft).map((s) => +s.o.toFixed(3));
const sfx = cuts.map((c, i) => `<audio id="sx${i}" class="clip" src="${whoosh}" data-start="${Math.max(0, c - 0.12).toFixed(3)}" data-duration="0.4" data-track-index="${3 + (i % 2)}" data-volume="0.55"></audio>`);
if (spec.hook) sfx.push(`<audio id="sxh" class="clip" src="${pop}" data-start="0.12" data-duration="0.12" data-track-index="5" data-volume="0.6"></audio>`);
(spec.chips || []).forEach((c, i) => sfx.push(`<audio id="sxc${i}" class="clip" src="${pop}" data-start="${c.at}" data-duration="0.12" data-track-index="6" data-volume="0.45"></audio>`));
if (spec.end) sfx.push(`<audio id="sxe" class="clip" src="${whoosh}" data-start="${(endAt - 0.2).toFixed(3)}" data-duration="0.4" data-track-index="7" data-volume="0.6"></audio>`);

const hookHtml = spec.hook ? `
      <div id="hook"${spec.hook.panel ? ' class="panel"' : ""}>
        ${spec.hook.kicker ? `<div class="kick" id="hk">${esc(spec.hook.kicker)}</div>` : ""}
        <h1 class="big" id="hb">${wordsHtml(spec.hook.text, spec.hook.hi)}</h1>
        ${spec.hook.sub ? `<div class="sub" id="hs">${esc(spec.hook.sub)}</div>` : ""}
      </div>` : "";
const capHtml = caps.map((c, i) => `<div class="cap" id="c${i}">${c.words.map((w) => `<span class="w${isHi(w, c.hi) ? " hi" : ""}">${esc(w)}</span>`).join(" ")}</div>`).join("\n        ");
const chipHtml = (spec.chips || []).map((c, i) => `<div class="chip" id="ch${i}" style="top:${c.y || 1080}px"><span class="dot"></span>${esc(c.text)}</div>`).join("\n      ");
const e = spec.end;
const endHtml = e ? `
      <div id="end">
        ${endImg ? `<div class="eimg" id="eimg"><img src="${endImg}" alt="" style="object-position:${e.imgPos || "50% 50%"}" /></div>` : ""}
        ${logo ? `<img class="elogo" id="elogo" src="${logo}" alt="" />` : ""}
        ${e.line ? `<div class="eline" id="eline">${wordsHtml(e.line, e.hi)}</div>` : ""}
        ${e.cta ? `<div class="ecta" id="ecta">${esc(e.cta)}</div>` : ""}
        ${e.note ? `<div class="enote" id="enote">${esc(e.note)}</div>` : ""}
      </div>
      <div id="wipe"></div>` : "";
const footHtml = spec.footnote ? `<div class="foot" id="foot">${esc(spec.footnote.text)}</div>` : "";
const labelHtml = spec.label ? `<div class="lbl" id="lbl">${esc(spec.label)}</div>` : "";

const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${esc(spec.title || spec.id)}</title>
    <style>
      body { margin: 0; background: ${st.ink}; }
      #root { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; background: ${st.ink}; font-family: "${st.font}", sans-serif; }
      #vw { position: absolute; inset: 0; overflow: hidden; }
      #vw video { width: 100%; height: 100%; object-fit: cover; display: block; }
      #root.square { background: radial-gradient(900px 700px at 50% 30%, #2a2420, ${st.ink} 70%); }
      #root.square #flash { top: ${st.vTop || 560}px; bottom: auto; height: 1350px; }
      #root.square #vw { top: ${st.vTop || 560}px; bottom: auto; height: 1350px; }
      #root.square #scrim { display: none; }
      #root.square #hook { padding-top: 110px; gap: 20px; }
      #root.square #hook .big { font-size: ${spec.hook?.size || 92}px; -webkit-text-stroke: 0; }
      #root.square .cap { -webkit-text-stroke: 12px ${st.ink}; }
      #flash { position: absolute; inset: 0; background: #fff; opacity: 0; pointer-events: none; }
      #scrim { position: absolute; left: 0; right: 0; top: 0; height: 900px; opacity: 0;
        background: radial-gradient(1200px 760px at 50% 18%, rgba(10,8,6,0.82), rgba(10,8,6,0) 72%); }
      #hook { position: absolute; left: 0; right: 0; top: 0; padding: 200px 70px 0; box-sizing: border-box;
        display: flex; flex-direction: column; align-items: center; gap: 26px; text-align: center; }
      #hook.panel { left: 50px; right: 50px; top: 150px; padding: 56px 40px 60px; border-radius: 48px; background: rgba(22,19,15,0.94);
        box-shadow: 0 30px 80px rgba(0,0,0,0.45); }
      #hook .kick { padding: 14px 30px; border-radius: 999px; background: ${st.deep}; color: ${st.cream};
        font-weight: 800; font-size: 40px; letter-spacing: 0.02em; text-transform: uppercase; }
      #hook .big { margin: 0; font-weight: 900; font-size: ${spec.hook?.size || 112}px; line-height: 1.02; letter-spacing: -0.02em; color: #fff;
        -webkit-text-stroke: 14px ${st.ink}; paint-order: stroke fill; max-width: 960px; }
      #hook .big .w, .cap .w, .eline .w { display: inline-block; }
      #hook .big .hi, .cap .hi { color: ${st.accent}; }
      #hook .sub { font-weight: 800; font-size: 54px; color: ${st.ink}; background: ${st.accent}; padding: 10px 26px; border-radius: 18px; max-width: 900px; }
      .cap { position: absolute; left: 60px; right: 60px; top: ${st.capY}px; text-align: center; opacity: 0;
        font-weight: 900; font-size: ${st.capSize}px; line-height: 1.08; color: #fff; letter-spacing: -0.01em;
        -webkit-text-stroke: 13px ${st.ink}; paint-order: stroke fill; }
      .chip { position: absolute; left: 60px; display: flex; align-items: center; gap: 16px; padding: 20px 32px; border-radius: 999px;
        background: ${st.cream}; color: ${st.brand}; font-weight: 800; font-size: 40px; opacity: 0; box-shadow: 0 20px 50px rgba(0,0,0,0.35); }
      .chip .dot { width: 20px; height: 20px; border-radius: 50%; background: ${st.brand}; }
      .foot { position: absolute; left: 60px; right: 60px; bottom: 120px; text-align: center; font-weight: 600; font-size: 24px; color: rgba(255,255,255,0.88);
        text-shadow: 0 2px 6px rgba(0,0,0,0.8); opacity: 0; }
      .lbl { position: absolute; left: 40px; top: 60px; padding: 8px 18px; border-radius: 999px; background: rgba(0,0,0,0.55); color: #fff; font-weight: 700; font-size: 24px; }
      #end { position: absolute; inset: 0; background: ${st.cream}; opacity: 0; display: flex; flex-direction: column; align-items: center;
        justify-content: center; gap: 44px; padding: 140px 70px; box-sizing: border-box; }
      #end .eimg { width: 940px; height: ${e?.imgH || 700}px; border-radius: 44px; overflow: hidden; box-shadow: 0 30px 70px rgba(0,0,0,0.28); }
      #end .eimg img { width: 100%; height: 100%; object-fit: cover; display: block; }
      #end .elogo { width: 420px; }
      #end .eline { font-weight: 900; font-size: 76px; line-height: 1.02; text-align: center; color: ${st.deep}; letter-spacing: -0.01em; }
      #end .eline .hi { color: ${st.brand}; }
      #end .ecta { padding: 22px 46px; border-radius: 999px; background: ${st.brand}; color: ${st.cream}; font-weight: 800; font-size: 42px; }
      #end .enote { font-weight: 600; font-size: 26px; color: ${st.brand}; opacity: 0.8; }
      #wipe { position: absolute; inset: 0; background: ${st.brand}; opacity: 0; }
      #cover { position: absolute; inset: 0; }
    </style>
  </head>
  <body>
    <div id="root"${spec.layout === "square" ? ' class="square"' : ""} data-composition-id="${spec.id}" data-start="0" data-duration="${DUR}" data-width="${W}" data-height="${H}">
      <div id="vw"><video id="v" class="clip" src="base.mp4" data-start="0" data-duration="${DUR}" data-track-index="0" muted playsinline></video></div>
      <div id="flash"></div>
      <div id="scrim"></div>
      ${capHtml}
      ${chipHtml}
      ${footHtml}
      ${hookHtml}
      ${labelHtml}
      ${endHtml}
      <audio id="a" class="clip" src="base.mp4" data-start="0" data-duration="${DUR}" data-track-index="1" data-volume="${spec.origVol ?? 1}"></audio>
      ${vo ? `<audio id="vo" class="clip" src="${vo}" data-start="${spec.vo.start || 0}" data-duration="${spec.vo.d}" data-track-index="2" data-volume="${spec.vo.vol || 1}"></audio>` : ""}
      ${sfx.join("\n      ")}
    </div>
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
    <script>
      (function () {
        window.__timelines = window.__timelines || {};
        var tl = gsap.timeline({ paused: true });
        var CUTS = ${JSON.stringify(cuts)}, SEGS = ${JSON.stringify(segs.map((s) => [+s.o.toFixed(3), +s.d.toFixed(3)]))};
        var CAPS = ${JSON.stringify(caps.map((c) => [+c.a.toFixed(3), +c.b.toFixed(3), c.wt ? c.wt.map((x) => +x.toFixed(3)) : null]))};
        var SOFT = ${JSON.stringify(segs.map((s) => !!s.soft))};
        var END = ${DUR}, ENDAT = ${endAt.toFixed(3)}, HOOK = ${hookUntil};

        // slow push-in per segment, punch on every cut
        SEGS.forEach(function (s, i) {
          tl.fromTo("#vw", { scale: i ? (SOFT[i] ? 1.04 : 1.12) : 1.06 }, { scale: 1, duration: 0.38, ease: "back.out(1.6)", immediateRender: !i }, s[0]);
          tl.to("#vw", { scale: 1.05, duration: Math.max(0.2, s[1] - 0.4), ease: "sine.inOut" }, s[0] + 0.38);
        });
        CUTS.forEach(function (c) {
          tl.fromTo("#flash", { opacity: 0.45 }, { opacity: 0, duration: 0.22, ease: "power2.out", immediateRender: false }, c);
        });

        // hook
        if (document.getElementById("hook")) {
          tl.fromTo("#scrim", { opacity: 0 }, { opacity: 1, duration: 0.2, ease: "power1.out" }, 0);
          if (document.getElementById("hk")) tl.from("#hk", { y: -40, opacity: 0, scale: 0.8, duration: 0.3, ease: "back.out(2.4)" }, 0.08);
          tl.from("#hb .w", { yPercent: 80, opacity: 0, scale: 0.7, duration: 0.32, ease: "back.out(2.2)", stagger: 0.06 }, 0.12);
          if (document.getElementById("hs")) tl.from("#hs", { y: 40, opacity: 0, duration: 0.3, ease: "power3.out" }, 0.5);
          tl.fromTo("#hb", { scale: 1 }, { scale: 1.04, duration: Math.max(0.5, Math.min(HOOK, 4) - 0.4), ease: "sine.out" }, 0.4);
          if (HOOK < END) {
            tl.to("#hook", { yPercent: -60, opacity: 0, duration: 0.3, ease: "power3.in" }, HOOK - 0.3);
            tl.to("#scrim", { opacity: 0, duration: 0.3, ease: "power1.in" }, HOOK - 0.2);
          }
        }

        // captions: word-by-word pop
        CAPS.forEach(function (c, i) {
          var id = "#c" + i, words = document.querySelectorAll(id + " .w"), n = words.length;
          var step = Math.min(0.12, (c[1] - c[0]) / Math.max(1, n) * 0.7);
          tl.set(id, { opacity: 1 }, c[0]);
          if (c[2]) words.forEach(function (w, j) {
            tl.from(w, { scale: 0.6, yPercent: 30, opacity: 0, duration: 0.16, ease: "back.out(2.6)" }, c[2][j]);
            tl.fromTo(w, { color: "#ffffff" }, { color: w.classList.contains("hi") ? "${st.accent}" : "${st.accent2 || "#ffffff"}", duration: 0.08, immediateRender: false }, c[2][j]);
          });
          else tl.from(id + " .w", { scale: 0.6, yPercent: 30, opacity: 0, duration: 0.18, ease: "back.out(2.6)", stagger: step }, c[0]);
          tl.set(id, { opacity: 0 }, c[1]);
        });

        // chips
        ${(spec.chips || []).map((c, i) => `tl.fromTo("#ch${i}", { opacity: 0, x: -80, scale: 0.85 }, { opacity: 1, x: 0, scale: 1, duration: 0.4, ease: "back.out(2)" }, ${c.at});
        tl.to("#ch${i}", { opacity: 0, x: -40, duration: 0.22, ease: "power2.in" }, ${(c.at + c.d).toFixed(2)});`).join("\n        ")}
        ${spec.footnote ? `tl.fromTo("#foot", { opacity: 0 }, { opacity: 1, duration: 0.3 }, ${spec.footnote.at}); tl.to("#foot", { opacity: 0, duration: 0.2 }, ${(spec.footnote.at + spec.footnote.d).toFixed(2)});` : ""}

        // end card
        if (document.getElementById("end")) {
          tl.set("#wipe", { yPercent: 101, opacity: 1 }, 0);
          tl.fromTo("#wipe", { yPercent: 101 }, { yPercent: 0, duration: 0.28, ease: "power3.in", immediateRender: false }, ENDAT - 0.28);
          tl.set("#end", { opacity: 1 }, ENDAT);
          tl.to("#wipe", { yPercent: -101, duration: 0.38, ease: "power3.out" }, ENDAT + 0.02);
          if (document.getElementById("eimg")) tl.from("#eimg", { y: 80, scale: 0.9, opacity: 0, duration: 0.5, ease: "expo.out" }, ENDAT + 0.12);
          if (document.getElementById("elogo")) tl.from("#elogo", { scale: 0.6, opacity: 0, duration: 0.45, ease: "back.out(2)" }, ENDAT + 0.25);
          if (document.getElementById("eline")) tl.from("#eline .w", { yPercent: 60, opacity: 0, duration: 0.3, ease: "power3.out", stagger: 0.05 }, ENDAT + 0.4);
          if (document.getElementById("ecta")) {
            tl.from("#ecta", { y: 40, opacity: 0, scale: 0.85, duration: 0.4, ease: "back.out(2.2)" }, ENDAT + 0.65);
            tl.to("#ecta", { scale: 1.05, duration: 0.35, ease: "sine.inOut", yoyo: true, repeat: Math.max(1, Math.floor((END - ENDAT - 1.1) / 0.35)) }, ENDAT + 1.05);
          }
          if (document.getElementById("enote")) tl.from("#enote", { opacity: 0, duration: 0.3 }, ENDAT + 0.8);
        }
        window.__timelines["${spec.id}"] = tl;
      })();
    </script>
  </body>
</html>
`;
fs.writeFileSync(path.join(out, "index.html"), html);
const HF = "npx --yes " + (process.env.CLIPOS_HYPERFRAMES || "hyperframes@0.6.97");
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ name: "clip-" + spec.id, private: true, scripts: {
  dev: `${HF} preview`,
  check: `${HF} lint && ${HF} validate && ${HF} inspect`,
  render: `${HF} render` } }, null, 2) + "\n");
fs.writeFileSync(path.join(out, "cutlist.json"), JSON.stringify({ duration: DUR, segments: segs, captions: caps.map((c) => ({ a: +c.a.toFixed(2), b: +c.b.toFixed(2), text: c.words.join(" ") })) }, null, 2));
console.log(`${spec.id}: ${DUR.toFixed(2)}s, ${segs.length} segments, ${caps.length} caption chunks -> ${out}`);
