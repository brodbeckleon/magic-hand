import type { Sample } from "../swipe/shape.ts";
import type { Hand } from "../types.ts";

/** One continuous hand movement, measured in hand lengths. */
export interface Movement {
  dx: number;
  dy: number;
  /** Duration from start to stop, s. */
  duration: number;
  /** Time from the start until |dx| first reached `atDistance` hand lengths (null if never). */
  timeTo: (distance: number) => number | null;
  /**
   * The palm positions, from the frame before the hand started to move until it came to rest, so
   * calibration can replay the movement through a swipe detector. Kept in memory only (MHR08).
   * Absent for movements that were not measured from frames.
   */
  samples?: readonly Sample[];
}

const START_SPEED = 3; // hand lengths / s
const STOP_SPEED = 1.2;
const STOP_HOLD = 0.12; // s below STOP_SPEED that ends a movement
const MIN_DX = 1.0; // hand lengths; smaller movements are fidgeting
/**
 * Frames without the hand up to this long do not end a movement (as the swipe detector's maxGap):
 * a fast hand is often missed on a frame or two, and ending there cut one swipe into two short ones.
 */
export const SEGMENT_MAX_GAP = 0.2;
/** Faster than this (hand lengths / s) across a gap or between frames is another hand, not a movement. */
const MAX_SPEED = 40;

/**
 * Splits a stream of palm positions into movements (start when the hand speeds up, end when it
 * comes to rest) so the practice swipes can be measured in full, not just up to a threshold.
 */
export class MovementSegmenter {
  private prev: { t: number; hand: Hand } | null = null;
  private current: { t: number; hand: Hand }[] | null = null;
  private slowSince: number | null = null;

  /** Feeds one frame; returns a movement when one just ended. */
  update(t: number, hand: Hand | null): Movement | null {
    if (!hand) {
      // A short gap keeps the movement (and the point before it): it continues when the hand is back.
      if (this.prev && t - this.prev.t <= SEGMENT_MAX_GAP) return null;
      const done = this.finish();
      this.prev = null;
      return done;
    }
    const prev = this.prev;
    this.prev = { t, hand };
    if (!prev || t <= prev.t) return null;
    if (t - prev.t > SEGMENT_MAX_GAP) {
      // Back after a long gap: whatever was going on ended at the last point seen.
      const done = this.finish();
      return done;
    }
    const speed = Math.hypot(hand.cx - prev.hand.cx, hand.cy - prev.hand.cy) / hand.scale / (t - prev.t);
    if (speed > MAX_SPEED) {
      // A jump (another hand, a misdetection): end the movement here, start fresh from this point.
      return this.finish();
    }

    if (!this.current) {
      if (speed >= START_SPEED) this.current = [prev, { t, hand }];
      return null;
    }
    this.current.push({ t, hand });
    if (speed < STOP_SPEED) {
      this.slowSince ??= t;
      if (t - this.slowSince >= STOP_HOLD) return this.finish();
    } else {
      this.slowSince = null;
    }
    return null;
  }

  private finish(): Movement | null {
    const pts = this.current;
    this.current = null;
    this.slowSince = null;
    if (!pts || pts.length < 3) return null;
    const a = pts[0]!;
    const b = pts[pts.length - 1]!;
    const scales = pts.map((p) => p.hand.scale).sort((x, y) => x - y);
    const scale = scales[Math.floor(scales.length / 2)]!;
    const dx = (b.hand.cx - a.hand.cx) / scale;
    const dy = (b.hand.cy - a.hand.cy) / scale;
    if (Math.abs(dx) < MIN_DX) return null;
    return {
      dx,
      dy,
      duration: b.t - a.t,
      samples: pts,
      timeTo: (distance) => {
        for (const p of pts) if (Math.abs(p.hand.cx - a.hand.cx) / scale >= distance) return p.t - a.t;
        return null;
      },
    };
  }
}

export type PracticeDirection = "left" | "right";

/**
 * The direction (in the mirrored view, as the presenter sees it) that means `command`: swiping left
 * is "next" unless the direction is reversed.
 */
export function practiceDirection(command: "next" | "prev", reverse: boolean): PracticeDirection {
  const nextIsLeft = !reverse;
  return (command === "next") === nextIsLeft ? "left" : "right";
}

/**
 * What a movement means in the practice step for one direction:
 *  - "swipe": in that direction and horizontal enough: recorded,
 *  - "diagonal": in that direction but too steep: explained, not recorded,
 *  - "other": the other direction, typically the hand coming back after a swipe: ignored. Practising
 *    one direction at a time is what keeps this movement from counting as a swipe the other way.
 */
export function judgePracticeMove(m: Pick<Movement, "dx" | "dy">, want: PracticeDirection, maxSlope: number): "swipe" | "diagonal" | "other" {
  if ((m.dx < 0 ? "left" : "right") !== want) return "other";
  return Math.abs(m.dy) > maxSlope * Math.abs(m.dx) ? "diagonal" : "swipe";
}
