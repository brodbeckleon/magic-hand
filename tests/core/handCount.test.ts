import { nextTwoHandsAt, oneHandEnough, raisedWrists, TWO_HANDS_HOLD_S, wantsSecondHand } from "../../src/core/pipeline/handCount.ts";
import type { PoseObs } from "../../src/core/types.ts";

const ASPECT = 4 / 3;
/** Shoulder width (normalised x); shoulders at y 0.3 around x 0.5. */
const SW = 0.2;
type Arm = "down" | "up" | "level" | "unseen" | "noElbow";

/**
 * A person facing the camera. Each arm: hanging straight down, forearm up (hand at shoulder
 * height), forearm level (pointing sideways), wrist not seen, or elbow not seen. Unmirrored, so the
 * person's left arm (13/15) is on the right of the picture.
 */
function pose(left: Arm, right: Arm): PoseObs {
  const lms = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.2, z: 0, visibility: 0.9 }));
  lms[11] = { x: 0.5 + SW / 2, y: 0.3, z: 0, visibility: 0.9 };
  lms[12] = { x: 0.5 - SW / 2, y: 0.3, z: 0, visibility: 0.9 };
  for (const [side, arm, e, w] of [[1, left, 13, 15], [-1, right, 14, 16]] as const) {
    const ex = 0.5 + side * SW * 0.6;
    const ey = 0.45;
    lms[e] = { x: ex, y: ey, z: 0, visibility: arm === "noElbow" ? 0.1 : 0.9 };
    const f = 0.15; // forearm length (picture heights)
    const wrist =
      arm === "up" ? { x: ex, y: ey - f } :
      arm === "level" ? { x: ex + side * (f / ASPECT), y: ey } :
      arm === "noElbow" ? { x: ex, y: ey - f } : { x: ex, y: ey + f };
    lms[w] = { ...wrist, z: 0, visibility: arm === "unseen" ? 0.1 : 0.9 };
  }
  return { landmarks: lms };
}

const wristOf = (p: PoseObs, i: 15 | 16) => ({ x: p.landmarks[i]!.x, y: p.landmarks[i]!.y });

describe("raisedWrists", () => {
  it("counts forearms pointing up or sideways, not hanging arms", () => {
    expect(raisedWrists(pose("down", "down"), ASPECT)).toHaveLength(0);
    expect(raisedWrists(pose("up", "down"), ASPECT)).toEqual([wristOf(pose("up", "down"), 15)]);
    expect(raisedWrists(pose("level", "up"), ASPECT)).toHaveLength(2);
  });

  it("ignores wrists it cannot see; a wrist without a visible elbow counts as raised", () => {
    expect(raisedWrists(pose("unseen", "down"), ASPECT)).toHaveLength(0);
    expect(raisedWrists(pose("noElbow", "down"), ASPECT)).toHaveLength(1);
  });
});

describe("wantsSecondHand", () => {
  it("is satisfied with the one raised hand being tracked", () => {
    const p = pose("down", "up");
    expect(wantsSecondHand(p, [wristOf(p, 16)], ASPECT)).toBe(false);
    // The hand model's wrist is a little off the pose's: still the same hand.
    expect(wantsSecondHand(p, [{ x: wristOf(p, 16).x + 0.03, y: wristOf(p, 16).y - 0.02 }], ASPECT)).toBe(false);
  });

  it("wants a second hand when the other hand is raised too", () => {
    const p = pose("up", "up");
    expect(wantsSecondHand(p, [wristOf(p, 16)], ASPECT)).toBe(true);
  });

  it("wants a second hand when the model follows a resting hand and the raised one is not seen", () => {
    const p = pose("down", "up");
    expect(wantsSecondHand(p, [wristOf(p, 15)], ASPECT)).toBe(true);
  });

  it("does not ask for more while nothing is tracked (the whole picture is searched anyway), keeps two found hands", () => {
    const p = pose("up", "up");
    expect(wantsSecondHand(p, [], ASPECT)).toBe(false);
    expect(wantsSecondHand(pose("down", "down"), [wristOf(p, 15), wristOf(p, 16)], ASPECT)).toBe(true);
  });
});

describe("one hand enough", () => {
  const step = (prev: number, t: number, o: Partial<Parameters<typeof nextTwoHandsAt>[1]> = {}) =>
    nextTwoHandsAt(prev, { t, persons: 1, hands: 1, second: null, ...o });

  it("only with exactly one person in view", () => {
    for (const persons of [0, 2, 3]) {
      let at = -Infinity;
      for (let t = 0; t <= 5; t += 0.1) at = step(at, t, { persons });
      expect(oneHandEnough(at, 5)).toBe(false);
    }
    expect(oneHandEnough(step(-Infinity, 5), 5)).toBe(true);
  });

  it("keeps looking for two hands for a while after a reason, then goes back to one", () => {
    let at = step(-Infinity, 1, { second: true });
    expect(oneHandEnough(at, 1)).toBe(false);
    at = step(at, 1.5, { second: false });
    at = step(at, 2, { hands: 2 });
    expect(oneHandEnough(at, 2 + TWO_HANDS_HOLD_S - 0.1)).toBe(false);
    at = step(at, 2 + TWO_HANDS_HOLD_S, { second: false });
    expect(oneHandEnough(at, 2 + TWO_HANDS_HOLD_S)).toBe(true);
  });
});
