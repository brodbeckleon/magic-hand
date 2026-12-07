import type { FocusKind } from "../../core/focus/classify.ts";
import type { PipelineSnapshot } from "../../core/pipeline/GesturePipeline.ts";

/**
 * The state the presenting bar shows at a glance (coloured symbol, icon and label, never colour
 * alone). "warning": the slide keys would go to another app, which wins over everything else,
 * because then neither swipes nor the slide buttons reach the presentation. Whether a hand is seen
 * is shown on top of "calibrating" / "active", frame by frame (data-seen).
 */
export type PillState = "paused" | "calibrating" | "active" | "warning";

export function pillState(i: { paused: boolean; calibrated: boolean; focus: FocusKind }): PillState {
  if (i.focus === "other") return "warning";
  if (i.paused) return "paused";
  return i.calibrated ? "active" : "calibrating";
}

/** The label next to the symbol (i18n key). */
export const PILL_LABEL: Record<Exclude<PillState, "warning">, string> = {
  paused: "pill.paused",
  calibrating: "pill.waiting",
  active: "pill.ready",
};

/**
 * The live status line: who controls the slides with several people in view (or the progress of
 * someone taking over), otherwise whether a hand is seen, and before calibration that gestures are
 * not active yet. `key` changes only when the text does.
 */
export function liveStatus(s: PipelineSnapshot): { key: string; text: string; args?: Record<string, unknown>; claim: number } {
  const confirmed = s.persons.filter((p) => p.confirmed);
  if (confirmed.length >= 2) {
    // The speaker holding a hand still is not taking over (it is the same sign).
    const claim = Math.max(0, ...confirmed.filter((p) => !p.active).map((p) => p.claim));
    if (claim > 0.05) {
      const p = Math.round(claim * 10) * 10; // steps of 10 %: the text does not flicker every frame
      return { key: `t${p}`, text: "pill.takeover", args: { p }, claim };
    }
    const slot = confirmed.find((p) => p.active)?.slot;
    return slot ? { key: `c${slot}`, text: "pill.status.controls", args: { n: slot }, claim: 0 } : { key: "x", text: "pill.status.nobody", claim: 0 };
  }
  if (!s.calibrated) {
    return s.hands.length ? { key: "uh", text: "pill.status.holdStill", claim: 0 } : { key: "u0", text: "pill.status.notActive", claim: 0 };
  }
  return s.hands.length ? { key: "h", text: "pill.status.handSeen", claim: 0 } : { key: "0", text: "pill.status.noHand", claim: 0 };
}
