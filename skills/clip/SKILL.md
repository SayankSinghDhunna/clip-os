---
name: clip
description: Use when the user wants to turn a long video (podcast, talk, interview, livestream recording, webinar) into short vertical clips, reels, Shorts or TikToks, or says "clip this video", "make reels from this", "find the best moments", "cut this into shorts", "add captions to clips". Runs Clip OS - ingest, find, pick, build, render - on a local video file.
---

# Clip OS: long video -> captioned 9:16 reels

All steps run the Clip OS CLI: `node "${CLAUDE_PLUGIN_ROOT}/src/cli.mjs" <step> ...` (call it `clipos` below).
Projects are written to `~/clipos/projects/<slug>/` (or `$CLIPOS_HOME`).

## Ground rules

- **Local files only, and only video the user has the rights to clip** (their own, or a client's who asked them).
  If they paste a link, ask them to download the file themselves first; don't download it for them.
  If it's clearly someone else's show and they don't say they have permission, ask once before going on.
- **One render at a time.** Rendering is memory-hungry; `render` refuses while another render runs. Don't bypass it.
- **Draft quality first**; only render `--quality standard` (or `high`) for picks the user has approved.
- `find` runs on the user's Claude subscription via `claude -p` (no API key). `--engine api` uses the Anthropic API
  instead and needs `ANTHROPIC_API_KEY`; only use it if the user asks.

## Steps

0. **Check once per machine:** `clipos doctor`. If anything is ✗, offer `/clip-os:setup` and stop until it passes.
1. **Ingest:** `clipos ingest "<file>" --slug <short-name>` (add `--kicker "Guest on Show"` if the user names the
   show/guest; `--lang hi` for mostly-Hindi audio; `--from/--to` seconds to test a stretch of a long video).
   ~1 min of transcription per 10 min of video with the `small` model. Run it in the background for long videos.
2. **Find:** `clipos find <slug>`. Claude reads the transcript and writes `candidates.md`: 15-30 moments for a 20-min
   video (fewer for short ones), each with a score, hook formula, tone and hook-card text. Takes ~20-60 s.
3. **Pick:** show the user the top candidates as a short table (id, score, length, title, hook card) and ask which to
   make. If they said "just do it" or gave a number ("make 3"), take the top N by score that don't overlap.
   Record picks by changing `- [ ]` to `- [x]` in `candidates.md` (they can also edit the hook-card text there),
   or pass `--ids c01,c04` to build.
4. **Build:** `clipos build <slug>` (or `--ids ...`). Looks: `--template clean` (default, yellow word-pop),
   `mono` (black and white, underlined key words, for serious clips), `quote` (hook on a colour block, for opinions),
   `tone` (picks per clip from the tone `find` tagged). Re-transcribes each clip for tight word timing and crops
   16:9 footage to the speaker's face, shot by shot. ~1 min per clip.
   Before rendering, read `<project>/work/<id>.captions.txt` and fix obvious mishears by adding
   `[["wrong words", "right words"], ...]` to `<project>/fixes.json`, then build again.
5. **Render:** `clipos render <slug>` (draft). ~2-4 min per clip on a laptop, one after another. Run in the background.
   Output: `<project>/renders/<reel-id>_draft.mp4`. Tell the user the paths.

`clipos status <slug>` shows where a project stands.

## Hinglish captions

Whisper writes Hindi in Devanagari and garbles Hindi word timings. For Roman-script Hinglish captions:
1. `clipos hinglish segs <slug> <cid>` prints numbered sentence segments (needs the `medium` model:
   `/clip-os:setup --model medium`).
2. Write a text file with one Roman Hinglish line per segment, `"<n> text"` (you can transliterate them yourself;
   keep English words in English), then `clipos hinglish write <slug> <cid> <file.txt>`.
3. `clipos build <slug> --ids <cid>` picks those captions up.

## When something fails

- `CHECK FAIL` on render: read `<project>/reels/<id>/check.log`. A headless "AudioContext" error is retried once
  automatically; if it repeats, try again later.
- `whisper model ... not found`: `/clip-os:setup` (or `--model medium`).
- `claude -p` errors: the user must have run `claude` once and logged in; or use `--engine api`.
