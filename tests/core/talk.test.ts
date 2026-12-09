import { autotune } from "../../src/core/calibration/autotune.ts";
import { MovementSegmenter, type Movement } from "../../src/core/calibration/practice.ts";
import { replaySwipe, talkTriggers, TalkRecorder, tuneAgainstTalk, type TalkRecording } from "../../src/core/calibration/talk.ts";
import { DEFAULT_SWIPE_PARAMS, type SwipeParams } from "../../src/core/swipe/params.ts";
import type { Hand, Side } from "../../src/core/types.ts";
import { arc } from "../support/talk.ts";
import { TraceBuilder, type Frame } from "../support/traces.ts";

// Hand length 40 px throughout.
function segment(frames: Frame[]): Movement[] {
  const seg = new MovementSegmenter();
  return frames.map((f) => seg.update(f.t, f.hand)).filter((m): m is Movement => m !== null);
}

/** Three brisk practice swipes each way (5.5 hand lengths, ~20 hand lengths per s), as in the e2e tests. */
function practice(): Movement[] {
  const b = new TraceBuilder().hold(0.3);
  for (const dir of [-1, 1]) for (let i = 0; i < 3; i++) b.move(dir * 220, 6, 0.28).hold(0.5).move(-dir * 220, -6, 0.28).hold(0.5);
  // Only the moves in the practised direction are kept by the practice step; both are swipes here.
  return segment(b.frames);
}

function record(frames: Frame[], side: Side = "right"): TalkRecording {
  const r = new TalkRecorder();
  for (const f of frames) r.update(f.t, f.hand ? { [side]: f.hand } : {});
  return r.recording;
}

/** Repeats a talking movement and its way back for about `seconds`, each after the last one's return period. */
function talking(move: (b: TraceBuilder, dir: 1 | -1) => TraceBuilder, seconds = 12): Frame[] {
  const b = new TraceBuilder().hold(0.5);
  let dir: 1 | -1 = 1;
  while (b.frames.length / 30 < seconds) {
    move(b, dir).hold(1.1);
    dir = dir === 1 ? -1 : 1;
  }
  return b.frames;
}

const swipes = practice();
const base: SwipeParams = { ...DEFAULT_SWIPE_PARAMS, ...autotune(swipes).params };
const everySwipeCounts = (p: SwipeParams) => swipes.every((m) => replaySwipe(m, p) !== null);

describe("TalkRecorder", () => {
  it("counts only the time with a hand in view, and keeps both hands apart", () => {
    const r = new TalkRecorder();
    const hand: Hand = { cx: 300, cy: 200, scale: 40 };
    for (let i = 0; i <= 60; i++) r.update(i / 30, i < 30 ? { left: hand } : {});
    const rec = r.recording;
    expect(rec.seconds).toBeCloseTo(29 / 30, 5);
    expect(rec.left.filter((f) => f.hand)).toHaveLength(30);
    expect(rec.right.filter((f) => f.hand)).toHaveLength(0);
  });
});

describe("talkTriggers", () => {
  const big = talking((b, dir) => b.move(dir * 180, 0, 0.4));

  it("replays talking through the swipe detector", () => {
    expect(talkTriggers(record(big), base).length).toBeGreaterThan(5);
    expect(talkTriggers(record(talking((b, dir) => b.move(dir * 40, 0, 0.3))), base)).toEqual([]);
  });

  it("both hands moving together change one slide, not two", () => {
    const r = new TalkRecorder();
    for (const f of big) r.update(f.t, f.hand ? { left: f.hand, right: { ...f.hand, cx: f.hand.cx + 200 } } : {});
    expect(talkTriggers(r.recording, base)).toEqual(talkTriggers(record(big), base));
  });

  it("only the hands that may change slides count", () => {
    expect(talkTriggers(record(big, "left"), base, ["right"])).toEqual([]);
  });
});

describe("tuneAgainstTalk", () => {
  it("practice swipes replay as swipes with the values tuned from them", () => {
    expect(swipes).toHaveLength(12);
    expect(everySwipeCounts(base)).toBe(true);
  });

  it("without talking nothing is checked or changed", () => {
    const r = tuneAgainstTalk(base, swipes, []);
    expect(r.verdict).toBe("none");
    expect(r.params).toEqual({ ...base, minSpeed: 0, minStraightness: 0 });
  });

  it("a few seconds are not enough to learn from", () => {
    const short = record(talking((b, dir) => b.move(dir * 180, 0, 0.4), 3));
    expect(tuneAgainstTalk(base, swipes, [short]).verdict).toBe("none");
  });

  it("small talking movements: nothing to do", () => {
    const r = tuneAgainstTalk(base, swipes, [record(talking((b, dir) => b.move(dir * 40, 6, 0.3)))]);
    expect(r).toMatchObject({ verdict: "clean", before: 0, after: 0 });
    expect(r.params.minSpeed).toBe(0);
  });

  it("talking as wide as a swipe but slower: a minimum speed between the two", () => {
    // 4.5 hand lengths at ~11 hand lengths per s; the swipes reach ~20.
    const r = tuneAgainstTalk(base, swipes, [record(talking((b, dir) => b.move(dir * 180, 0, 0.4)))]);
    expect(r.verdict).toBe("separated");
    expect(r.before).toBeGreaterThan(5);
    expect(r.after).toBe(0);
    expect(r.params.minSpeed).toBeGreaterThan(11.5);
    expect(r.params.minSpeed).toBeLessThan(17);
    expect(r.params.distance).toBe(base.distance);
    expect(r.params.minStraightness).toBe(0);
    expect(everySwipeCounts(r.params)).toBe(true);
  });

  it("talking wider than the swipes and just as fast, but swinging back: a minimum straightness", () => {
    const wave = (b: TraceBuilder, dir: 1 | -1) => b.move(dir * 100, 0, 0.13).move(-dir * 30, 0, 0.07).move(dir * 100, 0, 0.13);
    const r = tuneAgainstTalk(base, swipes, [record(talking(wave))]);
    expect(r.verdict).toBe("separated");
    expect(r.params.minStraightness).toBeGreaterThan(0.74);
    expect(r.params.minSpeed).toBe(0);
    expect(everySwipeCounts(r.params)).toBe(true);
  });

  it("talking a bit shorter than the swipes but just as fast: a longer distance", () => {
    const r = tuneAgainstTalk(base, swipes, [record(talking((b, dir) => b.move(dir * 140, 0, 0.2)))]);
    expect(r.verdict).toBe("separated");
    expect(r.params.distance).toBeGreaterThan(140 / 40);
    expect(r.params.window).toBeGreaterThan(base.window);
    expect(everySwipeCounts(r.params)).toBe(true);
  });

  it("talking that looks exactly like the swipes cannot be told apart: no swipe is given up", () => {
    const r = tuneAgainstTalk(base, swipes, [record(talking((b, dir) => b.move(dir * 220, 6, 0.28)))]);
    expect(r.verdict).toBe("overlap");
    expect(r.after).toBe(r.before);
    expect(everySwipeCounts(r.params)).toBe(true);
  });

  it("some talking like the swipes, some slower: the slower is stopped, the rest is reported", () => {
    const mixed = talking((b, dir) => (dir === 1 ? b.move(180, 0, 0.4) : b.move(-220, 6, 0.28)), 16);
    const r = tuneAgainstTalk(base, swipes, [record(mixed)]);
    expect(r.verdict).toBe("overlap");
    expect(r.after).toBeGreaterThan(0);
    expect(r.after).toBeLessThan(r.before);
    expect(everySwipeCounts(r.params)).toBe(true);
  });

  it("several presenters: every presenter's talking counts", () => {
    const calm = record(talking((b, dir) => b.move(dir * 40, 0, 0.3)));
    const lively = record(talking((b, dir) => b.move(dir * 180, 0, 0.4)));
    expect(tuneAgainstTalk(base, swipes, [calm, lively]).verdict).toBe("separated");
  });

  it("circling hands are stopped too", () => {
    const circles = record(talking((b, dir) => arc(b, dir * 140, 70, 0.3)));
    const r = tuneAgainstTalk(base, swipes, [circles]);
    expect(r.before).toBeGreaterThan(0);
    expect(r.after).toBe(0);
    expect(everySwipeCounts(r.params)).toBe(true);
  });
});
