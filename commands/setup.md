---
description: Install what Clip OS needs (ffmpeg, whisper.cpp, a Whisper model, the face-crop Python packages) and run the doctor
argument-hint: "[--model medium] [--no-system]"
---
Set up Clip OS on this machine.

1. Run: `bash "${CLAUDE_PLUGIN_ROOT}/install.sh" $ARGUMENTS`. On macOS it uses Homebrew for ffmpeg, whisper-cpp and node,
   makes a Python venv in `~/.cache/clipos/venv`, and downloads the Whisper `small` model (466 MB) if none is found.
   On Linux it prints the apt line for anything missing instead of installing system packages.
2. Show the doctor's result. If something is still missing, give the user the exact fix line it printed. Don't run
   `sudo` yourself.
3. If all is set, tell them the next step in one line: "Say: clip this video ~/path/to/video.mp4".
