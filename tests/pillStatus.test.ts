import { liveStatus, PILL_LABEL, pillState } from "../src/app/screens/pillStatus.ts";
import type { PipelineSnapshot } from "../src/core/pipeline/GesturePipeline.ts";
import de from "../src/i18n/de.json";
import en from "../src/i18n/en.json";

/** The parts of a snapshot liveStatus reads. */
const snap = (o: { calibrated?: boolean; hands?: number; persons?: { slot: number; active: boolean; claim?: number }[] }) =>
  ({
    calibrated: o.calibrated ?? true,
    hands: Array.from({ length: o.hands ?? 0 }, () => ({})),
    persons: (o.persons ?? []).map((p) => ({ confirmed: true, claim: 0, ...p })),
  }) as unknown as PipelineSnapshot;

describe("pillState", () => {
  it("shows paused, not armed and active", () => {
    expect(pillState({ paused: true, calibrated: true, focus: "presenter" })).toBe("paused");
    expect(pillState({ paused: false, calibrated: false, focus: "presenter" })).toBe("calibrating");
    expect(pillState({ paused: false, calibrated: true, focus: "unknown" })).toBe("active");
  });

  it("warns above everything when the keys would go to another app", () => {
    for (const paused of [false, true]) for (const calibrated of [false, true]) {
      expect(pillState({ paused, calibrated, focus: "other" })).toBe("warning");
    }
    // Our own window or the presentation in front: no warning.
    expect(pillState({ paused: false, calibrated: true, focus: "self" })).toBe("active");
  });

  it("has a label for every state but the warning (which names the app)", () => {
    for (const key of Object.values(PILL_LABEL)) {
      const [a, b] = key.split(".");
      expect((en as Record<string, Record<string, unknown>>)[a!]![b!]).toBeTypeOf("string");
      expect((de as Record<string, Record<string, unknown>>)[a!]![b!]).toBeTypeOf("string");
    }
  });
});

describe("liveStatus", () => {
  it("before calibration says that gestures are not active yet, and what to do with a hand in view", () => {
    expect(liveStatus(snap({ calibrated: false })).text).toBe("pill.status.notActive");
    expect(liveStatus(snap({ calibrated: false, hands: 1 })).text).toBe("pill.status.holdStill");
  });

  it("once armed, whether a hand is seen", () => {
    expect(liveStatus(snap({})).text).toBe("pill.status.noHand");
    expect(liveStatus(snap({ hands: 1 })).text).toBe("pill.status.handSeen");
  });

  it("with several people, who controls the slides or how far someone is taking over", () => {
    expect(liveStatus(snap({ persons: [{ slot: 1, active: false }, { slot: 2, active: true }] }))).toMatchObject({ text: "pill.status.controls", args: { n: 2 } });
    expect(liveStatus(snap({ persons: [{ slot: 1, active: false }, { slot: 2, active: false }] })).text).toBe("pill.status.nobody");
    expect(liveStatus(snap({ persons: [{ slot: 1, active: false, claim: 0.42 }, { slot: 2, active: true }] }))).toMatchObject({ text: "pill.takeover", args: { p: 40 }, claim: 0.42 });
  });

  it("keeps the key while the text stays the same (no rewrite on every frame)", () => {
    const keys = [snap({}), snap({}), snap({ hands: 1 }), snap({ calibrated: false })].map((s) => liveStatus(s).key);
    expect(keys[0]).toBe(keys[1]);
    expect(new Set(keys).size).toBe(3);
  });
});
