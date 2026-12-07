import { clamp } from "../geometry.ts";
import { DEFAULT_SWIPE_PARAMS, type SwipeParams } from "../swipe/params.ts";
import type { Movement } from "./practice.ts";

export const AUTOTUNE_BOUNDS = {
  distance: [1.8, 4.0],
  window: [0.35, 0.8],
  maxSlope: [0.6, 1.4],
} as const;

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export type TunedParams = Pick<SwipeParams, "distance" | "window" | "maxSlope">;

export interface AutotuneResult {
  params: TunedParams;
  /** How many practice swipes were usable. */
  used: number;
}

/** Fewer usable swipes than this and a presenter's practice tunes nothing. */
export const MIN_USABLE = 2;

/** Practice swipes horizontal enough to learn from (same limit as the practice step: steeper is not a swipe). */
export function usableSwipes(swipes: readonly Movement[]): Movement[] {
  return swipes.filter((s) => Math.abs(s.dx) > 0 && Math.abs(s.dy) <= AUTOTUNE_BOUNDS.maxSlope[1] * Math.abs(s.dx));
}

/** 60 % of the typical swipe, so a normal swipe clears it comfortably. */
function tuneDistance(usable: readonly Movement[]): number {
  const B = AUTOTUNE_BOUNDS.distance;
  return clamp(round(0.6 * median(usable.map((s) => Math.abs(s.dx))), 0.1), B[0], B[1]);
}

/** 1.3x the time the swipes typically need to cover `distance`. */
function tuneWindow(usable: readonly Movement[], distance: number): number {
  const B = AUTOTUNE_BOUNDS.window;
  const times = usable.map((s) => s.timeTo(distance)).filter((t): t is number => t !== null);
  return clamp(round(1.3 * (times.length ? median(times) : DEFAULT_SWIPE_PARAMS.window), 0.05), B[0], B[1]);
}

/** 1.3x the most diagonal swipe (nobody swipes perfectly horizontally). */
function tuneSlope(usable: readonly Movement[]): number {
  const B = AUTOTUNE_BOUNDS.maxSlope;
  return clamp(round(1.3 * Math.max(...usable.map((s) => Math.abs(s.dy / s.dx))), 0.05), B[0], B[1]);
}

function defaults(): TunedParams {
  const { distance, window, maxSlope } = DEFAULT_SWIPE_PARAMS;
  return { distance, window, maxSlope };
}

/**
 * Derives swipe thresholds from the presenter's own practice swipes:
 *  - distance: 60 % of their typical swipe, so a normal swipe clears it comfortably,
 *  - window: 1.3x the time they typically need to cover that distance,
 *  - maxSlope: 1.3x their most diagonal swipe (they are not perfectly horizontal).
 * Each value stays within safe bounds; with fewer than 2 swipes the defaults are kept.
 */
export function autotune(swipes: readonly Movement[]): AutotuneResult {
  const usable = usableSwipes(swipes);
  if (usable.length < MIN_USABLE) return { params: defaults(), used: usable.length };
  const distance = tuneDistance(usable);
  return { params: { distance, window: tuneWindow(usable, distance), maxSlope: tuneSlope(usable) }, used: usable.length };
}

export interface GroupAutotuneResult extends AutotuneResult {
  /** Each presenter's own result; `used < MIN_USABLE` means their practice does not count. */
  people: AutotuneResult[];
  /** How many presenters' practice counts. */
  counted: number;
}

/**
 * Thresholds for several presenters who share the app (one after the other). Pooling everyone's
 * swipes and taking the median would fail whoever swipes shorter or slower than the rest, so each
 * presenter is tuned on their own and the most generous value wins:
 *  - distance: the shortest of anyone's,
 *  - window: at that shared distance, the time the slowest presenter needs,
 *  - maxSlope: the steepest of anyone's.
 * Presenters with too few usable swipes do not count. With one presenter this is `autotune`.
 */
export function autotuneGroup(people: readonly (readonly Movement[])[]): GroupAutotuneResult {
  const each = people.map((swipes) => autotune(swipes));
  const sets = people.map(usableSwipes).filter((u) => u.length >= MIN_USABLE);
  if (sets.length === 0) return { params: defaults(), used: 0, people: each, counted: 0 };
  const distance = Math.min(...sets.map(tuneDistance));
  const window = Math.max(...sets.map((u) => tuneWindow(u, distance)));
  const maxSlope = Math.max(...sets.map(tuneSlope));
  return { params: { distance, window, maxSlope }, used: sets.reduce((n, u) => n + u.length, 0), people: each, counted: sets.length };
}

/** True where a tuned value sits at its most generous bound: explaining gestures trigger more easily there. */
export function atGenerousBound(p: TunedParams): boolean {
  const B = AUTOTUNE_BOUNDS;
  return p.distance <= B.distance[0] || p.window >= B.window[1] || p.maxSlope >= B.maxSlope[1];
}

const round = (v: number, step: number) => Number((Math.round(v / step) * step).toFixed(2));
