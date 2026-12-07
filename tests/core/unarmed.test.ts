import { EXPLAIN_EVERY_S, GesturePipeline } from "../../src/core/pipeline/GesturePipeline.ts";
import type { FrameObs } from "../../src/core/types.ts";
import { toFrames } from "../support/landmarks.ts";
import { TraceBuilder } from "../support/traces.ts";

const events = (p: GesturePipeline, frames: FrameObs[], paused = false) => frames.flatMap((f) => p.step(f, paused).events);

describe("swiping before gestures are armed", () => {
  it("changes nothing but is explained, with the hand that swiped", () => {
    const p = new GesturePipeline();
    // A quick swipe right away: no hold-still first.
    const ev = events(p, toFrames(new TraceBuilder().move(-160, 0, 0.25).hold(0.3).frames));
    expect(ev.some((e) => e.type === "trigger")).toBe(false);
    expect(ev.filter((e) => e.type === "ignored_uncalibrated")).toEqual([expect.objectContaining({ side: "right", person: 0 })]);
  });

  it("only for movements that would have been a swipe: slow or vertical movements stay quiet", () => {
    const p = new GesturePipeline();
    const ev = events(p, toFrames(new TraceBuilder().move(-60, 0, 0.6).hold(0.3).move(0, -200, 0.25).hold(0.3).frames));
    expect(ev.filter((e) => e.type === "ignored_uncalibrated")).toEqual([]);
  });

  it(`at most once every ${EXPLAIN_EVERY_S} s`, () => {
    const p = new GesturePipeline();
    // Pauses shorter than the 1 s hold that arms gestures; the swipes come after the 1 s return time.
    const t = new TraceBuilder();
    for (let i = 0; i < 4; i++) t.move(-160, 0, 0.25).hold(0.9).move(160, 0, 0.25).hold(0.9);
    const ev = events(p, toFrames(t.frames)).filter((e) => e.type === "ignored_uncalibrated");
    expect(ev.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < ev.length; i++) expect(ev[i]!.t - ev[i - 1]!.t).toBeGreaterThanOrEqual(EXPLAIN_EVERY_S);
  });

  it("stops once armed: then swipes trigger and nothing is explained", () => {
    const p = new GesturePipeline();
    const ev = events(p, toFrames(new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3).frames));
    expect(ev.filter((e) => e.type === "trigger")).toHaveLength(1);
    expect(ev.filter((e) => e.type === "ignored_uncalibrated")).toEqual([]);
  });

  it("starts again after recalibration, and stays quiet while paused", () => {
    const p = new GesturePipeline();
    events(p, toFrames(new TraceBuilder().calibrated().hold(0.2).frames));
    p.resetCalibration();
    const swipe = () => toFrames(new TraceBuilder().move(-160, 0, 0.25).hold(0.3).frames).map((f) => ({ ...f, t: f.t + 10 }));
    expect(events(p, swipe(), true)).toEqual([]);
    expect(events(p, swipe().map((f) => ({ ...f, t: f.t + 10 }))).some((e) => e.type === "ignored_uncalibrated")).toBe(true);
  });
});
