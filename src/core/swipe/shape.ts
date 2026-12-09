// How a movement moves, beyond how far: the measures that tell a swipe from talking with the hands.
import type { Hand } from "../types.ts";

export interface Sample {
  readonly t: number;
  readonly hand: Hand;
}

/** Top palm speed between consecutive frames, in hand lengths per s (`ref` = hand length in px). */
export function topSpeed(samples: readonly Sample[], ref: number): number {
  let peak = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    if (b.t > a.t) peak = Math.max(peak, Math.hypot(b.hand.cx - a.hand.cx, b.hand.cy - a.hand.cy) / ref / (b.t - a.t));
  }
  return peak;
}

/**
 * Index of the last sample before the hand noticeably (10 % of `threshold` px) moved away from the
 * first one: where the movement started.
 */
export function onsetIndex(samples: readonly Sample[], threshold: number): number {
  const h0 = samples[0]!.hand;
  for (let i = 1; i < samples.length; i++) {
    const h = samples[i]!.hand;
    if (Math.hypot(h.cx - h0.cx, h.cy - h0.cy) > 0.1 * threshold) return i - 1;
  }
  return 0;
}

/**
 * 0..1: the distance from where the movement started (see `onsetIndex`) to the last sample, divided
 * by the length of the path in between. A straight stroke is close to 1 (tracking jitter keeps it a
 * little below), a half circle about 0.64, a hand waving back and forth much less.
 */
export function straightness(samples: readonly Sample[], threshold: number): number {
  const i0 = onsetIndex(samples, threshold);
  const a = samples[i0]!.hand;
  const b = samples[samples.length - 1]!.hand;
  let path = 0;
  for (let i = i0 + 1; i < samples.length; i++) {
    const p = samples[i - 1]!.hand;
    const q = samples[i]!.hand;
    path += Math.hypot(q.cx - p.cx, q.cy - p.cy);
  }
  return path > 0 ? Math.hypot(b.cx - a.cx, b.cy - a.cy) / path : 1;
}
