# Changelog

## 0.1.0 · 2026-12-11

First public release.

- `clipos ingest`: local video file -> 16 kHz audio, silence map, word-level Whisper transcript (whisper.cpp),
  with drift correction across pauses. Phone videos with rotation metadata are handled. `--from/--to` for an excerpt.
- `clipos find`: Claude reads the transcript and returns 15-30 standalone moments for a 20-minute video, each
  with a score, hook formula, tone, hook-card text and caption keywords. Runs on your Claude subscription through
  `claude -p` (no API key); `--engine api` uses the Anthropic API instead.
- Pick by ticking `candidates.md`, or `--ids`.
- `clipos build`: per-clip re-transcription for tight captions, word-pop captions, hook card, punch-in on every cut,
  shot-by-shot face-centred crop for 16:9 sources (Haar + YuNet), four looks: clean, mono, quote, tone.
- `clipos render`: HyperFrames render, one at a time, draft/standard/high.
- `clipos hinglish`: Roman-script Hinglish captions from Whisper's Hindi sentence timings.
- `clipos doctor` and `install.sh`.
- Caption fixes (`fixes.json`) can replace one word with several; highlight phrases from `find` are split into words.
- Claude Code plugin: `clip` skill ("clip this video"), `/clip-os:clip`, `/clip-os:setup`, `/clip-os:doctor`, `/clip-os:status`.
