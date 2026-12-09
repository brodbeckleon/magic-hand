// Calibration against talking with the hands (MHR07): the presenter talks for a while as when
// presenting, and the swipe limits are set between those movements and their practice swipes.
import { clamp } from "../geometry.ts";
import { SWIPE_PARAM_RANGES, type SwipeParams } from "../swipe/params.ts";
import { SwipeDetector } from "../swipe/SwipeDetector.ts";
import type { Hand, Side } from "../types.ts";
import { AUTOTUNE_BOUNDS } from "./autotune.ts";
import type { Movement } from "./practice.ts";

/** Seconds of talking (with a hand in view) the calibration step records. */
export const TALK_SECONDS = 20;
/** Shorter recordings are not used: too little to learn from. */
export const TALK_MIN_SECONDS = 5;
/** Longer pauses between frames do not count as time in view (the camera stalled). */
const MAX_FRAME_GAP = 0.25;

export interface TalkFrame {
  readonly t: number;
  /** Palm of this hand, null when it was not in view on that frame. */
  readonly hand: Hand | null;
}

/** Palm positions per hand while talking. Kept in memory only and dropped with the wizard (MHR08). */
export interface TalkRecording {
  readonly left: readonly TalkFrame[];
  readonly right: readonly TalkFrame[];
  /** Time with at least one hand in view, s. */
  readonly seconds: number;
}

export class TalkRecorder {
  private readonly left: TalkFrame[] = [];
  private readonly right: TalkFrame[] = [];
  private seconds = 0;
  private lastT: number | null = null;

  update(t: number, hands: Partial<Record<Side, Hand>>): void {
    if (this.lastT !== null && t <= this.lastT) return;
    if (this.lastT !== null && (hands.left || hands.right)) this.seconds += Math.min(t - this.lastT, MAX_FRAME_GAP);
    this.lastT = t;
    this.left.push({ t, hand: hands.left ?? null });
    this.right.push({ t, hand: hands.right ?? null });
  }

  get recording(): TalkRecording {
    return { left: this.left.slice(), right: this.right.slice(), seconds: this.seconds };
  }
}

/**
 * When talking would have changed a slide with `params`: each hand through its own detector, as in
 * the app. A trigger starts the return period for both hands (HandLock), so the other hand moving
 * at the same time does not count again.
 */
export function talkTriggers(rec: TalkRecording, params: SwipeParams, sides: readonly Side[] = ["left", "right"]): number[] {
  const times: number[] = [];
  for (const side of sides) {
    const frames = rec[side];
    if (!frames.length) continue;
    const d = new SwipeDetector(params);
    d.forceCalibrated(frames[0]!.t - 1);
    for (const f of frames) {
      const e = d.update(f.t, f.hand);
      if (e === "next" || e === "prev") times.push(f.t);
    }
  }
  times.sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of times) if (!out.length || t - out[out.length - 1]! >= params.returnTime) out.push(t);
  return out;
}

/** How a practice swipe looked to the detector when it changed the slide. */
export interface SwipeShape {
  /** Top speed, hand lengths per s. */
  speed: number;
  /** 0..1, see SwipeParams.minStraightness. */
  straightness: number;
  /** Length of the whole movement, hand lengths. */
  distance: number;
}

/**
 * Replays a practice swipe through a detector with `params`, after a short rest where it started
 * (the detector sees the hand resting before a swipe in the app too). Null when it would not have
 * changed a slide.
 */
export function replaySwipe(m: Movement, params: SwipeParams): SwipeShape | null {
  const s = m.samples;
  if (!s || s.length < 2) return null;
  const d = new SwipeDetector(params);
  const t0 = s[0]!.t;
  d.forceCalibrated(t0 - 2);
  const dt = Math.max(1 / 60, (s[s.length - 1]!.t - t0) / (s.length - 1));
  for (let i = Math.round(0.3 / dt); i > 0; i--) d.update(t0 - i * dt, s[0]!.hand);
  for (const p of s) {
    const e = d.update(p.t, p.hand);
    if (e === "next" || e === "prev") return { speed: d.lastSpeed, straightness: d.lastStraightness, distance: Math.abs(m.dx) };
    if (e) return null;
  }
  return null;
}

/**
 * What the talking step found:
 *  - "none": no talking recorded (skipped), nothing checked,
 *  - "clean": nothing the presenter did while talking would have changed a slide,
 *  - "separated": some would have, and the new limits stop all of them while every practice swipe
 *    still counts,
 *  - "overlap": some talking movements look just like the swipes; the limits stop as many as they
 *    can without losing a swipe (`after` is how many are left).
 */
export type TalkVerdict = "none" | "clean" | "separated" | "overlap";

export interface TalkTuneResult {
  /** `base` with distance (and with it the window), minSpeed and minStraightness tuned. */
  params: SwipeParams;
  /** Talking movements that would have changed a slide with `base`. */
  before: number;
  /** The same with `params`. */
  after: number;
  verdict: TalkVerdict;
  /** Talking used, s. */
  seconds: number;
}

/** No limit is set closer than this share of the weakest practice swipe's value. */
const SWIPE_MARGIN = 0.8;
/** Grid steps per limit between off and that cap. */
const STEPS = 4;
type Knob = "distance" | "minSpeed" | "minStraightness";
/** Equally strict candidates are tried in this order: speed told talking apart best in recordings (#21). */
const KNOBS: readonly Knob[] = ["minSpeed", "distance", "minStraightness"];
const ROUND: Record<Knob, number> = { distance: 0.1, minSpeed: 0.5, minStraightness: 0.05 };

/**
 * Sets the limits between the presenter's talking and their practice swipes. `base` are the values
 * from the swipes alone (autotune). If talking would change slides with them, limits from off to just
 * below the weakest swipe are tried, least strict first; the first that stops all talking wins and is
 * then moved halfway towards the swipes, so talking that is a bit livelier than in the recording is
 * still stopped and the swipes keep the same room. Every practice swipe that counts with `base` has
 * to count with the result too.
 */
export function tuneAgainstTalk(
  base: SwipeParams,
  swipes: readonly Movement[],
  talks: readonly TalkRecording[],
  sides: readonly Side[] = ["left", "right"],
): TalkTuneResult {
  const start: SwipeParams = { ...base, minSpeed: 0, minStraightness: 0 };
  const used = talks.filter((r) => r.seconds >= TALK_MIN_SECONDS);
  const seconds = used.reduce((s, r) => s + r.seconds, 0);
  const count = (p: SwipeParams) => used.reduce((n, r) => n + talkTriggers(r, p, sides).length, 0);
  if (!used.length) return { params: start, before: 0, after: 0, verdict: "none", seconds };
  const before = count(start);
  if (before === 0) return { params: start, before, after: 0, verdict: "clean", seconds };

  const kept = swipes.filter((m) => replaySwipe(m, start) !== null);
  const shapes = kept.map((m) => replaySwipe(m, start)!);
  if (!shapes.length) return { params: start, before, after: before, verdict: "overlap", seconds };
  const weakest = (f: (s: SwipeShape) => number) => SWIPE_MARGIN * Math.min(...shapes.map(f));
  const cap: Record<Knob, number> = {
    distance: Math.max(start.distance, Math.min(AUTOTUNE_BOUNDS.distance[1], weakest((s) => s.distance))),
    minSpeed: Math.min(SWIPE_PARAM_RANGES.minSpeed.max, weakest((s) => s.speed)),
    minStraightness: Math.min(SWIPE_PARAM_RANGES.minStraightness.max, weakest((s) => s.straightness)),
  };
  const from: Record<Knob, number> = { distance: start.distance, minSpeed: 0, minStraightness: 0 };
  const at = (k: Knob, step: number) => from[k] + ((cap[k] - from[k]) * step) / STEPS;
  const make = (v: Record<Knob, number>): SwipeParams => ({
    ...start,
    ...v,
    // A longer distance takes longer to cover: the window grows with it (the same mean speed).
    window: clamp(start.window * (v.distance / start.distance), AUTOTUNE_BOUNDS.window[0], Math.max(start.window, AUTOTUNE_BOUNDS.window[1])),
  });
  const keepsSwipes = (p: SwipeParams) => kept.every((m) => replaySwipe(m, p) !== null);

  // Every combination of steps, least strict first (fewest steps in total, then fewer limits on).
  const grid: Record<Knob, number>[] = [];
  for (let a = 0; a <= STEPS; a++) for (let b = 0; b <= STEPS; b++) for (let c = 0; c <= STEPS; c++) grid.push({ minSpeed: a, distance: b, minStraightness: c });
  const on = (g: Record<Knob, number>) => KNOBS.filter((k) => g[k] > 0).length;
  const sum = (g: Record<Knob, number>) => g.minSpeed + g.distance + g.minStraightness;
  const firstOn = (g: Record<Knob, number>) => KNOBS.findIndex((k) => g[k] > 0);
  grid.sort((x, y) => sum(x) - sum(y) || on(x) - on(y) || firstOn(x) - firstOn(y));

  let best: { steps: Record<Knob, number>; params: SwipeParams; n: number } | null = null;
  for (const steps of grid) {
    if (KNOBS.some((k) => steps[k] > 0 && cap[k] <= from[k])) continue; // that limit has no room
    const p = make({ distance: at("distance", steps.distance), minSpeed: at("minSpeed", steps.minSpeed), minStraightness: at("minStraightness", steps.minStraightness) });
    if (!keepsSwipes(p)) continue;
    const n = count(p);
    if (!best || n < best.n) best = { steps, params: p, n };
    if (n === 0) break;
  }
  if (!best || best.n === before) return { params: start, before, after: before, verdict: "overlap", seconds };
  /** Rounded for display, unless rounding loses a swipe or lets more talking through. */
  const rounded = (v: Record<Knob, number>, n: number) => {
    const r = make(Object.fromEntries(KNOBS.map((k) => [k, roundTo(v[k], ROUND[k])])) as Record<Knob, number>);
    const w = { ...r, window: roundTo(r.window, 0.05) };
    for (const p of [w, r]) if (keepsSwipes(p) && count(p) <= n) return p;
    return null;
  };
  const pick = (p: SwipeParams): Record<Knob, number> => ({ distance: p.distance, minSpeed: p.minSpeed, minStraightness: p.minStraightness });
  if (best.n > 0) return { params: rounded(pick(best.params), best.n) ?? best.params, before, after: best.n, verdict: "overlap", seconds };

  // Halfway from the first limits that stop all talking to the cap.
  const mid = pick(best.params);
  for (const k of KNOBS) if (best.steps[k] > 0) mid[k] = (mid[k] + cap[k]) / 2;
  const params = rounded(mid, 0) ?? rounded(pick(best.params), 0) ?? best.params;
  return { params, before, after: 0, verdict: "separated", seconds };
}

const roundTo = (v: number, step: number) => Number((Math.round(v / step) * step).toFixed(2));
