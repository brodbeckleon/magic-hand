import type { PoseObs } from "../types.ts";

/**
 * How many hands the hand model looks for with one person in view. While it tracks fewer hands than
 * it may look for, it searches the whole picture for hands (palm detection) on every frame: asking
 * for 2 with one hand up doubled its time (25 -> 53 ms per frame on a photo of one hand, CPU). So
 * with one person it looks for 1, unless the newest pose gives a reason to look for a second:
 *   - two hands are found already,
 *   - a raised wrist has no found hand at it: the other hand came up, or the model follows a
 *     resting hand (holding a clicker) while the raised one goes unseen.
 * Without a tracked hand it searches the whole picture anyway, so one is enough then too. Nobody or
 * several people in view: the usual count (2, or 4 with several people, see Engine.adaptNumHands).
 * Pure, so it can be tested without the models.
 */

/** Pose landmarks: shoulders, and [elbow, wrist] per arm. */
const L_SHOULDER = 11;
const R_SHOULDER = 12;
const ARMS = [[13, 15], [14, 16]] as const;

/** Below this pose visibility a landmark counts as not seen. */
const VISIBLE = 0.5;
/**
 * A wrist counts as raised while it is less than this share of the forearm below the elbow: the
 * forearm points less than ~30° below horizontal (a hanging arm points straight down).
 */
export const RAISED_DROP = 0.5;
/** A found hand belongs to a raised wrist within this many shoulder widths of it. */
export const MATCH_SHOULDERS = 0.6;
/** The same without visible shoulders, as a share of the picture height. */
export const MATCH_FALLBACK = 0.12;
/** Once a second hand was wanted, the model keeps looking for it this long (s). */
export const TWO_HANDS_HOLD_S = 2;

export interface Point {
  x: number;
  y: number;
}

const seen = (l: { visibility?: number } | undefined): boolean => !!l && (l.visibility ?? 1) >= VISIBLE;

/**
 * Wrists of a pose that are raised (full-frame normalised). A visible wrist whose elbow is not seen
 * counts as raised: better to look for one hand too many.
 */
export function raisedWrists(pose: PoseObs, aspect: number): Point[] {
  const lm = pose.landmarks;
  const out: Point[] = [];
  for (const [e, w] of ARMS) {
    const wrist = lm[w];
    const elbow = lm[e];
    if (!wrist || !seen(wrist)) continue;
    const at = { x: wrist.x, y: wrist.y };
    if (!seen(elbow)) {
      out.push(at);
      continue;
    }
    const forearm = Math.hypot((wrist.x - elbow!.x) * aspect, wrist.y - elbow!.y);
    if (wrist.y - elbow!.y < RAISED_DROP * forearm) out.push(at);
  }
  return out;
}

/**
 * Whether one person's pose and the hands found on the same frame (their wrists, landmark 0) give a
 * reason to look for a second hand.
 */
export function wantsSecondHand(pose: PoseObs, handWrists: readonly Point[], aspect: number): boolean {
  if (handWrists.length >= 2) return true;
  if (!handWrists.length) return false; // searching the whole picture anyway
  const ls = pose.landmarks[L_SHOULDER];
  const rs = pose.landmarks[R_SHOULDER];
  const reach = seen(ls) && seen(rs) ? MATCH_SHOULDERS * Math.hypot((ls!.x - rs!.x) * aspect, ls!.y - rs!.y) : MATCH_FALLBACK;
  const near = (h: Point, w: Point) => Math.hypot((h.x - w.x) * aspect, h.y - w.y) < reach;
  return raisedWrists(pose, aspect).some((w) => !handWrists.some((h) => near(h, w)));
}

export interface HandCountInput {
  /** Time of the analysed frame, s. */
  t: number;
  /** Confirmed people in view. */
  persons: number;
  /** Hands found on this frame. */
  hands: number;
  /** On frames with the one person's pose: wantsSecondHand(); otherwise null (nothing new). */
  second: boolean | null;
}

/** When a second hand was last wanted (anything but one person counts). */
export function nextTwoHandsAt(prev: number, i: HandCountInput): number {
  return i.persons !== 1 || i.hands >= 2 || i.second === true ? i.t : prev;
}

/** One hand is enough once nothing asked for a second one for TWO_HANDS_HOLD_S. */
export const oneHandEnough = (twoHandsAt: number, t: number): boolean => t - twoHandsAt >= TWO_HANDS_HOLD_S;
