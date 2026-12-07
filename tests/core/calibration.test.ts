import { atGenerousBound, autotune, AUTOTUNE_BOUNDS, autotuneGroup } from "../../src/core/calibration/autotune.ts";
import { checkFraming, meanLuma } from "../../src/core/calibration/framingCheck.ts";
import { MovementSegmenter, type Movement } from "../../src/core/calibration/practice.ts";
import { DEFAULT_SWIPE_PARAMS } from "../../src/core/swipe/params.ts";
import { TraceBuilder } from "../support/traces.ts";
import { person } from "../support/poses.ts";

function segment(frames: TraceBuilder["frames"]): Movement[] {
  const seg = new MovementSegmenter();
  return frames.map((f) => seg.update(f.t, f.hand)).filter((m): m is Movement => m !== null);
}

describe("MovementSegmenter", () => {
  it("measures each swipe in full", () => {
    const moves = segment(new TraceBuilder().hold(0.5).move(-160, 8, 0.3).hold(0.5).move(200, -20, 0.4).hold(0.5).frames);
    expect(moves).toHaveLength(2);
    expect(moves[0]!.dx).toBeCloseTo(-4, 1);
    expect(moves[0]!.dy).toBeCloseTo(0.2, 1);
    expect(moves[1]!.dx).toBeCloseTo(5, 1);
    expect(moves[0]!.duration).toBeGreaterThan(0.25);
    expect(moves[0]!.duration).toBeLessThan(0.5);
  });

  it("ignores slow drifting and small fidgets", () => {
    expect(segment(new TraceBuilder().move(-100, 0, 2.0).hold(0.3).frames)).toEqual([]);
    expect(segment(new TraceBuilder().hold(0.3).move(-25, 0, 0.1).hold(0.3).frames)).toEqual([]);
  });

  it("ends a movement when the hand disappears", () => {
    expect(segment(new TraceBuilder().hold(0.3).move(-160, 0, 0.3).gap(0.3).frames)).toHaveLength(1);
  });

  it("reports when a distance was reached", () => {
    const [m] = segment(new TraceBuilder().hold(0.3).move(-160, 0, 0.4).hold(0.4).frames);
    expect(m!.timeTo(2)).toBeGreaterThan(0.15);
    expect(m!.timeTo(2)).toBeLessThan(0.25);
    expect(m!.timeTo(10)).toBeNull();
  });
});

describe("autotune", () => {
  const mv = (dx: number, dy: number, duration: number): Movement => ({ dx, dy, duration, timeTo: (d) => (Math.abs(dx) >= d ? (duration * d) / Math.abs(dx) : null) });

  it("keeps the defaults with fewer than two usable swipes", () => {
    expect(autotune([mv(4, 0.5, 0.3)]).params.distance).toBe(DEFAULT_SWIPE_PARAMS.distance);
    expect(autotune([mv(1, 3, 0.3), mv(1, 3, 0.3)]).used).toBe(0); // steeper than any allowed angle
  });

  it("derives thresholds from the presenter's own swipes", () => {
    const r = autotune([mv(-5, 0.5, 0.3), mv(-4.5, 0.2, 0.35), mv(5, -1, 0.3), mv(5.5, 0.3, 0.25)]);
    expect(r.used).toBe(4);
    expect(r.params.distance).toBeCloseTo(0.6 * 5, 5);
    expect(r.params.maxSlope).toBe(AUTOTUNE_BOUNDS.maxSlope[0]); // 1.3 x 0.2 = 0.26, below the 0.4 floor
    expect(r.params.window).toBeGreaterThanOrEqual(AUTOTUNE_BOUNDS.window[0]);
  });

  it("clamps to safe bounds", () => {
    const tiny = autotune([mv(-1.2, 1.3, 0.9), mv(1.1, 1.2, 1.0)]);
    expect(tiny.params.distance).toBe(AUTOTUNE_BOUNDS.distance[0]);
    expect(tiny.params.maxSlope).toBe(AUTOTUNE_BOUNDS.maxSlope[1]);
    const huge = autotune([mv(-12, 0, 0.1), mv(12, 0, 0.1)]);
    expect(huge.params.distance).toBe(AUTOTUNE_BOUNDS.distance[1]);
    expect(huge.params.window).toBe(AUTOTUNE_BOUNDS.window[0]);
  });

  it("tuned values still accept the swipes they were learned from", () => {
    const moves = segment(new TraceBuilder().hold(0.4).move(-150, 10, 0.3).hold(0.5).move(160, 0, 0.3).hold(0.5).move(-170, -10, 0.35).hold(0.5).frames);
    const { params } = autotune(moves);
    for (const m of moves) {
      expect(Math.abs(m.dx)).toBeGreaterThan(params.distance);
      expect(m.timeTo(params.distance)!).toBeLessThan(params.window);
    }
  });
});

describe("autotuneGroup (several presenters)", () => {
  const mv = (dx: number, dy: number, duration: number): Movement => ({ dx, dy, duration, timeTo: (d) => (Math.abs(dx) >= d ? (duration * d) / Math.abs(dx) : null) });
  /** Long, fast, almost flat swipes. */
  const sweeping = [mv(-6, 0.3, 0.3), mv(-6.5, 0.2, 0.3), mv(6, -0.4, 0.3), mv(6.2, 0.3, 0.32)];
  /** Short, slow, tilted swipes. */
  const short = [mv(-3.4, 1.5, 0.55), mv(-3.2, 1.2, 0.6), mv(3.5, -1.6, 0.5), mv(3.3, 1.0, 0.6)];

  it("with one presenter it is the same as autotune", () => {
    const one = autotuneGroup([sweeping]);
    expect(one.params).toEqual(autotune(sweeping).params);
    expect(one.used).toBe(4);
    expect(one.counted).toBe(1);
  });

  it("takes the most generous value of anyone's, so both presenters' swipes count", () => {
    const a = autotune(sweeping).params;
    const b = autotune(short).params;
    const g = autotuneGroup([sweeping, short]);
    expect(g.counted).toBe(2);
    expect(g.used).toBe(8);
    expect(g.params.distance).toBe(Math.min(a.distance, b.distance));
    expect(g.params.maxSlope).toBe(Math.max(a.maxSlope, b.maxSlope));
    expect(g.params.window).toBeGreaterThanOrEqual(b.window - 1e-9);
    // Order does not matter.
    expect(autotuneGroup([short, sweeping]).params).toEqual(g.params);
    for (const m of [...sweeping, ...short]) {
      expect(Math.abs(m.dx)).toBeGreaterThan(g.params.distance);
      expect(m.timeTo(g.params.distance)!).toBeLessThan(g.params.window);
      expect(Math.abs(m.dy / m.dx)).toBeLessThanOrEqual(g.params.maxSlope);
    }
  });

  it("pooling everyone's swipes would leave the short swiper out; the group result does not", () => {
    const pooled = autotune([...sweeping, ...sweeping, ...short]).params;
    expect(short.some((m) => Math.abs(m.dx) < pooled.distance)).toBe(true);
    const g = autotuneGroup([sweeping, sweeping, short]).params;
    expect(short.every((m) => Math.abs(m.dx) > g.distance)).toBe(true);
  });

  it("the window is measured at the shared distance, not each presenter's own", () => {
    // Long but slow: on their own a long window for a far distance; at the shorter shared distance they are quick enough.
    const longSlow = [mv(-7, 0, 0.9), mv(7, 0, 0.9), mv(-7, 0, 0.95)];
    const shortFast = [mv(-3, 0, 0.15), mv(3, 0, 0.15)];
    const own = autotune(longSlow).params;
    const g = autotuneGroup([longSlow, shortFast]).params;
    expect(g.distance).toBe(autotune(shortFast).params.distance);
    expect(g.window).toBeLessThan(own.window);
    for (const m of longSlow) expect(m.timeTo(g.distance)!).toBeLessThan(g.window);
  });

  it("presenters with too few usable swipes do not count", () => {
    const g = autotuneGroup([sweeping, [mv(-1.5, 0.1, 0.8)]]);
    expect(g.counted).toBe(1);
    expect(g.params).toEqual(autotune(sweeping).params);
    expect(g.people[1]!.used).toBe(1);
    const none = autotuneGroup([[], [mv(-4, 0, 0.3)]]);
    expect(none.counted).toBe(0);
    expect(none.used).toBe(0);
    expect(none.params.distance).toBe(DEFAULT_SWIPE_PARAMS.distance);
  });

  it("says when a value sits at its most generous bound", () => {
    expect(atGenerousBound(autotune(sweeping).params)).toBe(false);
    expect(atGenerousBound({ distance: AUTOTUNE_BOUNDS.distance[0], window: 0.5, maxSlope: 1 })).toBe(true);
    expect(atGenerousBound({ distance: 3, window: AUTOTUNE_BOUNDS.window[1], maxSlope: 1 })).toBe(true);
    expect(atGenerousBound({ distance: 3, window: 0.5, maxSlope: AUTOTUNE_BOUNDS.maxSlope[1] })).toBe(true);
  });
});

describe("checkFraming", () => {
  it("judges light from the mean luma", () => {
    expect(meanLuma([10, 10, 10, 255, 20, 20, 20, 255])).toBeCloseTo(15, 5);
    expect(checkFraming(30, null, null).light).toBe("low");
    expect(checkFraming(120, null, null).light).toBe("ok");
    expect(checkFraming(250, null, null).light).toBe("high");
  });

  it("judges distance from the closest person's shoulder width", () => {
    expect(checkFraming(null, [person(0.5, 0.3, 0.03)], null).distance).toBe("low");
    expect(checkFraming(null, [person(0.5, 0.3, 0.15)], null).distance).toBe("ok");
    expect(checkFraming(null, [person(0.5, 0.1, 0.6)], null).distance).toBe("high");
    expect(checkFraming(null, [], null).distance).toBe("unknown");
  });

  it("judges whether the hand is big enough to track", () => {
    expect(checkFraming(null, null, 12).hand).toBe("low");
    expect(checkFraming(null, null, 40).hand).toBe("ok");
    expect(checkFraming(null, null, 30, 1280).hand).toBe("low"); // 15 px at 640
    expect(checkFraming(null, null, 12, 320).hand).toBe("ok"); // 24 px at 640
  });
});
