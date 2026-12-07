import { judgePracticeMove, MovementSegmenter, practiceDirection, type Movement } from "../../src/core/calibration/practice.ts";
import type { Hand } from "../../src/core/types.ts";

describe("practiceDirection", () => {
  it("swiping left is next unless the direction is reversed", () => {
    expect(practiceDirection("next", false)).toBe("left");
    expect(practiceDirection("prev", false)).toBe("right");
    expect(practiceDirection("next", true)).toBe("right");
    expect(practiceDirection("prev", true)).toBe("left");
  });
});

describe("judgePracticeMove", () => {
  it("records swipes in the step's direction", () => {
    expect(judgePracticeMove({ dx: -3, dy: 0.4 }, "left", 1.4)).toBe("swipe");
    expect(judgePracticeMove({ dx: 3, dy: -0.4 }, "right", 1.4)).toBe("swipe");
  });

  it("ignores the other direction, i.e. the hand coming back", () => {
    expect(judgePracticeMove({ dx: 2.8, dy: 0 }, "left", 1.4)).toBe("other");
    expect(judgePracticeMove({ dx: -2.8, dy: 0 }, "right", 1.4)).toBe("other");
    // Even a steep one: it is not this step's business.
    expect(judgePracticeMove({ dx: 1, dy: 3 }, "left", 1.4)).toBe("other");
  });

  it("explains swipes in the right direction that are too steep", () => {
    expect(judgePracticeMove({ dx: -1, dy: 2 }, "left", 1.4)).toBe("diagonal");
    expect(judgePracticeMove({ dx: -1, dy: 1.4 }, "left", 1.4)).toBe("swipe"); // at the limit
  });

  it("a swipe and its return, segmented, give one swipe for this step and one ignored movement", () => {
    const seg = new MovementSegmenter();
    const hand = (cx: number): Hand => ({ cx, cy: 200, scale: 40 }) as Hand;
    const moves: Movement[] = [];
    let t = 0;
    const at = (cx: number) => {
      const m = seg.update(t, hand(cx));
      if (m) moves.push(m);
      t += 1 / 30;
    };
    for (let i = 0; i < 10; i++) at(400); // rest
    for (let i = 1; i <= 8; i++) at(400 - i * 20); // brisk swipe left (4 hand lengths)
    for (let i = 0; i < 10; i++) at(240); // rest
    for (let i = 1; i <= 8; i++) at(240 + i * 20); // bringing the hand back, just as brisk
    for (let i = 0; i < 10; i++) at(400);
    expect(moves).toHaveLength(2); // the segmenter alone counts the return as a movement
    expect(moves.map((m) => judgePracticeMove(m, "left", 1.4))).toEqual(["swipe", "other"]);
  });
});

describe("MovementSegmenter with frames where the hand was missed", () => {
  /** Feeds positions at 30 fps (null = hand not found on that frame) and returns the movements. */
  const run = (xs: (number | null)[]) => {
    const seg = new MovementSegmenter();
    const out: Movement[] = [];
    xs.forEach((x, i) => {
      const m = seg.update(i / 30, x === null ? null : ({ cx: x, cy: 200, scale: 40 } as Hand));
      if (m) out.push(m);
    });
    const end = seg.update(xs.length / 30 + 1, null);
    if (end) out.push(end);
    return out;
  };
  const rest = (x: number, n = 10) => Array.from({ length: n }, () => x);
  /** A swipe left of 8 frames x 20 px = 160 px = 4 hand lengths. */
  const swipe = (): (number | null)[] => Array.from({ length: 8 }, (_, i) => 400 - (i + 1) * 20);

  it("one or two missed frames in the middle of a swipe keep it one movement, with its full reach", () => {
    const s = swipe();
    s[3] = null;
    s[4] = null;
    const moves = run([...rest(400), ...s, ...rest(240)]);
    expect(moves).toHaveLength(1);
    expect(moves[0]!.dx).toBeCloseTo(-4, 0);
  });

  it("a missed frame right at the start does not shorten it either", () => {
    const s = swipe();
    s[0] = null;
    const moves = run([...rest(400), ...s, ...rest(240)]);
    expect(moves).toHaveLength(1);
    expect(moves[0]!.dx).toBeLessThan(-3.4);
  });

  it("a longer gap (more than 0.2 s) ends the movement where the hand was last seen", () => {
    const s = swipe();
    const moves = run([...rest(400), ...s.slice(0, 4), ...Array.from({ length: 9 }, () => null), ...rest(240)]);
    expect(moves).toHaveLength(1);
    expect(moves[0]!.dx).toBeCloseTo(-2, 0); // 4 frames x 20 px, not the full way
  });

  it("a jump faster than a hand can move (another hand) is not part of the movement", () => {
    const moves = run([...rest(400), ...swipe(), 600, ...rest(600)]);
    expect(moves).toHaveLength(1);
    expect(moves[0]!.dx).toBeCloseTo(-4, 0);
  });
});
