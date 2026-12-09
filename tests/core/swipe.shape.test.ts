import { DEFAULT_SWIPE_PARAMS, PROTOTYPE_SWIPE_PARAMS, type SwipeParams } from "../../src/core/swipe/params.ts";
import { straightness, topSpeed } from "../../src/core/swipe/shape.ts";
import { SwipeDetector } from "../../src/core/swipe/SwipeDetector.ts";
import type { Hand } from "../../src/core/types.ts";
import { arc } from "../support/talk.ts";
import { TraceBuilder } from "../support/traces.ts";

function events(b: TraceBuilder, params: Partial<SwipeParams> = {}): string[] {
  const d = new SwipeDetector(params);
  return b.frames.map((f) => d.update(f.t, f.hand)).filter((e): e is NonNullable<typeof e> => e !== null);
}

const samples = (b: TraceBuilder) => b.frames.filter((f): f is { t: number; hand: Hand } => f.hand !== null);

describe("shape measures", () => {
  it("top speed in hand lengths per s", () => {
    // 160 px in 0.2 s with a 40 px hand: 20 hand lengths per s.
    expect(topSpeed(samples(new TraceBuilder().hold(0.2).move(-160, 0, 0.2)), 40)).toBeCloseTo(20, 5);
  });

  it("straight stroke ≈ 1, half circle ≈ 2/π, waving back and forth far less", () => {
    expect(straightness(samples(new TraceBuilder().hold(0.2).move(-160, 0, 0.2)), 100)).toBeCloseTo(1, 5);
    expect(straightness(samples(arc(new TraceBuilder().hold(0.2), -160, 80, 0.8)), 100)).toBeCloseTo(2 / Math.PI, 1);
    expect(straightness(samples(new TraceBuilder().hold(0.2).move(-80, 0, 0.2).move(60, 0, 0.15).move(-80, 0, 0.2)), 100)).toBeLessThan(0.5);
  });

  it("the hand resting before the movement does not count", () => {
    const b = new TraceBuilder().hold(0.3);
    for (let i = 0; i < 9; i++) b.move(i % 2 ? 1 : -1, 0, 1 / 30); // jitter while resting
    expect(straightness(samples(b.move(-160, 0, 0.2)), 100)).toBeCloseTo(1, 5);
  });
});

describe("minimum speed and straightness", () => {
  it("are off by default and in the prototype, so the golden behaviour stays", () => {
    for (const p of [DEFAULT_SWIPE_PARAMS, PROTOTYPE_SWIPE_PARAMS]) expect([p.minSpeed, p.minStraightness]).toEqual([0, 0]);
  });

  // 4 hand lengths in 0.42 s: about 9 hand lengths per s, fast enough for the default window.
  const brisk = () => new TraceBuilder().calibrated().move(-160, 0, 0.42).hold(1);
  const fast = () => new TraceBuilder().calibrated().move(-160, 0, 0.2).hold(1);

  it("a brisk movement is a swipe without a minimum speed, not with one above its speed", () => {
    expect(events(brisk())).toEqual(["calibrated", "next"]);
    expect(events(brisk(), { minSpeed: 12 })).toEqual(["calibrated"]);
    expect(events(fast(), { minSpeed: 12 })).toEqual(["calibrated", "next"]);
  });

  it("a movement that speeds up within the window still becomes a swipe", () => {
    const b = new TraceBuilder().calibrated().move(-100, 0, 0.3).move(-60, 0, 0.08).hold(1);
    expect(events(b, { minSpeed: 12 })).toEqual(["calibrated", "next"]);
  });

  it("a curved movement is no swipe once straightness is required; a straight one still is", () => {
    // A half circle 2.75 hand lengths wide: far enough only once it is clearly curved (~0.8).
    const curved = () => arc(new TraceBuilder().calibrated(), -110, 55, 0.4).hold(1);
    expect(events(curved())).toEqual(["calibrated", "next"]);
    expect(events(curved(), { minStraightness: 0.85 })).toEqual(["calibrated"]);
    expect(events(fast(), { minStraightness: 0.85 })).toEqual(["calibrated", "next"]);
  });

  it("the trigger reports how fast and how straight the swipe was", () => {
    const d = new SwipeDetector();
    for (const f of fast().frames) d.update(f.t, f.hand);
    expect(d.lastSpeed).toBeCloseTo(20, 5);
    expect(d.lastStraightness).toBeCloseTo(1, 5);
  });
});
