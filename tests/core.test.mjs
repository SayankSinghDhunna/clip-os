import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applyFixes, chunkCaptions, words2 } from "../src/build.mjs";
import { howMany, readPicks } from "../src/find.mjs";
import { lines } from "../src/ingest.mjs";
import { fixDrift, parseArgs, slugify } from "../src/lib.mjs";

const W = (s, t0 = 0, step = 0.3) => s.split(" ").map((w, i) => ({ w, t: t0 + i * step, e: t0 + i * step + 0.25 }));

test("howMany: 15-30 for a 20-minute video, fewer for short ones", () => {
  assert.equal(howMany(1200), 15);
  assert.equal(howMany(3600), 30);
  assert.equal(howMany(95), 3);
  assert.equal(howMany(1200, 5), 5);
});

test("chunkCaptions: max 3 words / 16 chars, breaks on punctuation", () => {
  const caps = chunkCaptions(W("This is the moment. Everything changed after that day"), 10, []);
  assert.ok(caps.every((c) => c.words.length <= 3));
  assert.deepEqual(caps[1].words, ["moment."]);
});

test("applyFixes: multi-word mishears, keeps punctuation, empty drops", () => {
  const out = applyFixes(W("I use chat GBT, um daily"), [["chat GBT", "ChatGPT"], ["um", ""]]);
  assert.deepEqual(out.map((x) => x.w), ["I", "use", "ChatGPT,", "daily"]);
  const two = applyFixes(W("koibe aisa"), [["koibe aisa", "koi bhi aisa"]]);
  assert.deepEqual(two.map((x) => x.w), ["koi", "bhi", "aisa"]);
  assert.ok(two[0].t < two[1].t && two[1].t < two[2].t);
});

test("fixDrift moves a word that starts inside a silence to its end", () => {
  const words = [{ w: "a", t: 0, e: 0.2 }, { w: "b", t: 1.0, e: 1.2 }];
  assert.equal(fixDrift(words, [[0.5, 1.6]]), 1);
  assert.equal(words[1].t, 1.6);
});

test("lines splits on sentences and pauses", () => {
  const l = lines([...W("one two three four five six."), ...W("seven", 5)]);
  assert.equal(l.length, 2);
});

test("readPicks reads ticks and edited hook text", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "clipos-"));
  fs.writeFileSync(path.join(d, "candidates.md"), `- [x] **c01** · 7/10\n  - Hook card: "New hook"\n- [ ] **c02** · 5/10\n  - Hook card: "x"\n`);
  assert.deepEqual(readPicks(d), { c01: { on_screen_hook: "New hook" } });
});

test("parseArgs and slugify", () => {
  assert.deepEqual(parseArgs(["ep", "--ids", "c01,c02", "--fast"]), { pos: ["ep"], opt: { ids: "c01,c02", fast: true } });
  assert.equal(slugify("My Episode #12 (final).mp4"), "my-episode-12-final-mp4");
});

test("words2 splits highlight phrases into matchable words", () => {
  assert.deepEqual(words2(["3 seconds", "Seconds!", "system"]), ["3", "seconds", "system"]);
});
