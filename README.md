<p align="center"><img src=".claude-plugin/icon.png" width="96" alt="Clip OS"></p>

# Clip OS

**One long video in. Captioned 9:16 reels out. Runs on your Claude subscription.**

A Claude Code plugin. Say *"clip this video"* and it transcribes your video, has Claude find the moments that stand on
their own, lets you pick, then builds and renders vertical reels with word-by-word captions, a hook card and a face-centred crop.

<p align="center"><img src="docs/media/hero.gif" width="100%" alt="A 71-second phone recording turned into three captioned vertical reels"></p>

<p align="center"><sub>A 71-second phone recording of me, turned into 3 reels: Claude found the moments in 9 s, <code>--template tone</code> picked each look.</sub></p>

## The looks

<p align="center"><img src="docs/media/looks.gif" width="90%" alt="The same clip in the clean, mono and quote looks"></p>

The same clip, three looks:

| `clean` | `mono` | `quote` | `tone` |
|---|---|---|---|
| Yellow word-pop captions, a punch-in and whoosh on every cut | Black and white, key words underlined, quiet. For serious or honest clips | The hook on a colour block, captions in that colour. For strong opinions | Picks one of the three per clip, from the tone Claude tagged (the hero above) |

## The problem

Clipping a podcast or a talk by hand takes hours: scrub 40 minutes for the five moments worth posting, cut each one,
reframe it to vertical, caption it word by word, and make the first second hook a stranger. Most AI clippers are a
monthly subscription on top of the AI plan you already pay for, upload your footage to someone else's server, and
give you little say in which moments get picked.

## How it works

```
ingest  ->  find  ->  pick  ->  build  ->  render
```

1. **Ingest.** Your local video file is transcribed on your machine with whisper.cpp, word by word. A silence map
   fixes Whisper's habit of drifting about a second across pauses. Phone footage in HDR is converted for you.
2. **Find.** Claude reads the transcript and returns the moments that work on their own: each opens on its strongest
   line, has a payoff, and makes sense to someone who never saw the rest. Each one comes with a score, the hook
   formula it uses, its tone, the text for the hook card and the words to highlight.
3. **Pick.** Tick the ones you want in `candidates.md` (and edit any hook text), or just tell Claude "make the top 3".
4. **Build.** Each pick is re-transcribed on its own for tight caption timing, cut on its camera shots, and cropped
   to keep the speaker's face centred shot by shot (OpenCV Haar + YuNet). Output: a [HyperFrames](https://www.npmjs.com/package/hyperframes)
   project per reel that you can preview and tweak before rendering.
5. **Render.** Draft first, final when you're happy. One render at a time, so an 8 GB laptop copes.

`find` runs through `claude -p` on your Claude subscription: no API key, nothing billed per clip (it counts toward
your plan's usage). Prefer the API? `clipos find <slug> --engine api` with `ANTHROPIC_API_KEY` set.

## How fast

Measured on a MacBook with 8 GB of RAM, `small` Whisper model:

| Step | Time |
|---|---|
| Ingest a 21-minute video | about 2.5 min |
| Find: 15-30 moments in a 20-minute video | about 20 s |
| Build one reel | 15 s (vertical source) to about 1 min (16:9 with face crop) |
| Render one 36-second reel, draft | about 1.5 min |

## Hinglish captions

Whisper writes Hindi in Devanagari and garbles its word timings. Clip OS keeps Whisper's sentence timings and lets
Claude write the line in Roman-script Hinglish, the way people actually type it, then spreads the words across each
sentence. In Claude Code: *"make Hinglish captions for c03"*. By hand: `clipos hinglish segs` / `clipos hinglish write`.

## Runs on an 8 GB laptop

Transcription runs locally with whisper.cpp, Claude does the thinking, and renders go strictly one at a time
(`render` refuses to start while another render is running). No GPU, no cloud upload of your footage.

## Install

In Claude Code:

```
/plugin marketplace add SayankSinghDhunna/clip-os
/plugin install clip-os@clip-os
/clip-os:setup
```

Or from a terminal:

```bash
git clone https://github.com/SayankSinghDhunna/clip-os && cd clip-os && ./install.sh
```

`install.sh` installs ffmpeg, whisper.cpp and Node with Homebrew on macOS (on Linux it prints the apt line), makes a
Python venv for the face crop in `~/.cache/clipos/venv`, downloads the Whisper `small` model (466 MB) if you don't
have one, and runs the doctor. Add `--model medium` for Hindi and Hinglish.

`clipos doctor` names exactly what is missing and how to fix it:

```
✓ ffmpeg + ffprobe                               ffmpeg version 8.1.1
✓ whisper.cpp (whisper-cli)                      found
✗ Python packages (opencv, numpy)                missing in python3
    fix: ./install.sh   (makes a venv in ~/.cache/clipos/venv from requirements.txt)
✓ Claude Code (for find, on your subscription)   2.1.332 (Claude Code)
```

Needs: macOS or Linux, Node 20+, Python 3.9+, and Claude Code logged in to a Claude plan.

## Use it

In Claude Code, just ask: *"clip this video ~/Videos/episode-12.mp4, make 3 reels in the mono look"*.

Or run the steps yourself:

```bash
clipos ingest ~/Videos/episode-12.mp4 --slug ep12 --kicker "Guest on My Show"
clipos find ep12                        # -> ~/clipos/projects/ep12/candidates.md, tick the ones you want
clipos build ep12 --template tone       # or --ids c01,c04  --template clean|mono|quote
clipos render ep12                      # draft; --quality standard for the final
clipos status ep12
```

Preview a reel before rendering: `cd ~/clipos/projects/ep12/reels/<id> && npm run dev`.

| Command | What it does |
|---|---|
| `/clip-os:clip <file>` | The whole flow, with Claude asking you which moments to keep |
| `/clip-os:setup` | Installs what's missing and runs the doctor |
| `/clip-os:doctor` | Checks ffmpeg, whisper.cpp, the Python packages and Claude Code |
| `/clip-os:status [slug]` | Your projects, or one project's picks, reels and renders |

**Only clip video you have the rights to:** your own, or a client's who asked you to. Clip OS takes local files only.

## What's in a project

```
~/clipos/projects/<slug>/
  transcript.txt      what Claude reads: "[seconds] line"
  candidates.md       the tick list
  candidates.json     every moment with score, hook, tone and keywords
  fixes.json          optional caption fixes: [["chat GBT", "ChatGPT"]]
  reels/<id>/         one HyperFrames project per reel (index.html is plain HTML + GSAP: edit it)
  renders/            <id>_draft.mp4
```

Set `CLIPOS_HOME` to keep projects somewhere else. Add your own look in `LOOKS` in `src/build.mjs`.

## What's inside

| Part | What it does |
|---|---|
| `skills/clip` | Lets Claude run the whole flow when you say "clip this video" |
| `commands/` | `clip`, `setup`, `doctor`, `status` |
| `src/` | The `clipos` CLI: ingest, find, build, render, doctor |
| `engine/` | Spec-to-reel builder, shot and face detection, the one-at-a-time render queue |
| `tools/hinglish.py` | Roman-script Hinglish captions |
| `assets/sfx/` | Two CC0 sound effects ([credits](assets/sfx/CREDITS.md)) |

## Coming next

- More looks: screen-recording demos with zoom-ins, and a story look with chapter cards.
- Picking clips for several pages at once (`pages.json` already tags each moment for a page; a guide is coming).

Part of a family of Claude Code plugins that run on your own Claude subscription, with
[Venture OS](https://github.com/SayankSinghDhunna/venture-os).

## License

MIT. Made by [Sayank Singh Dhunna](https://github.com/SayankSinghDhunna). See the [changelog](CHANGELOG.md).
