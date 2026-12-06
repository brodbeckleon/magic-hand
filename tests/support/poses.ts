import type { PoseObs } from "../../src/core/types.ts";

/** A standing person: 33 landmarks spread over a box, shoulders at 11/12. */
export function person(cx: number, top: number, shoulder: number): PoseObs {
  const lms = Array.from({ length: 33 }, (_, i) => ({
    x: cx + ((i % 5) - 2) * shoulder * 0.3,
    y: top + (i / 32) * shoulder * 4,
    z: 0,
    visibility: 0.9,
  }));
  lms[11] = { x: cx + shoulder / 2, y: top + shoulder, z: 0, visibility: 0.9 };
  lms[12] = { x: cx - shoulder / 2, y: top + shoulder, z: 0, visibility: 0.9 };
  return { landmarks: lms };
}

export type Arm = "down" | "up" | "level" | "unseen" | "noElbow";

/**
 * A person facing the camera with real arm positions (the landmarks of `person` are spread over a
 * box, not arms): shoulders at y 0.3 around `cx`, `shoulder` wide (normalised x). Each arm hangs
 * down, points up (hand at shoulder height), points sideways (level), or has its wrist or elbow not
 * seen. Unmirrored, so the person's left arm (13/15) is on the right of the picture.
 */
export function armsPose(left: Arm, right: Arm, { cx = 0.5, shoulder = 0.2, aspect = 4 / 3 } = {}): PoseObs {
  const lms = Array.from({ length: 33 }, () => ({ x: cx, y: 0.2, z: 0, visibility: 0.9 }));
  lms[11] = { x: cx + shoulder / 2, y: 0.3, z: 0, visibility: 0.9 };
  lms[12] = { x: cx - shoulder / 2, y: 0.3, z: 0, visibility: 0.9 };
  for (const [side, arm, e, w] of [[1, left, 13, 15], [-1, right, 14, 16]] as const) {
    const ex = cx + side * shoulder * 0.6;
    const ey = 0.45;
    lms[e] = { x: ex, y: ey, z: 0, visibility: arm === "noElbow" ? 0.1 : 0.9 };
    const f = 0.15; // forearm length (picture heights)
    const wrist =
      arm === "up" ? { x: ex, y: ey - f } :
      arm === "level" ? { x: ex + side * (f / aspect), y: ey } :
      arm === "noElbow" ? { x: ex, y: ey - f } : { x: ex, y: ey + f };
    lms[w] = { ...wrist, z: 0, visibility: arm === "unseen" ? 0.1 : 0.9 };
  }
  return { landmarks: lms };
}
