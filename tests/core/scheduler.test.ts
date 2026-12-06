import { LoadMeter, LOAD_BUDGET_MS, schedule } from "../../src/core/pipeline/scheduler.ts";

/** n frames at `fps`, feeding back when the face model last ran (as the engine does). */
const run = (n: number, o: Partial<Parameters<typeof schedule>[0]> = {}, fps = 30) => {
  let lastFace = -Infinity;
  let lastPose = -Infinity;
  return Array.from({ length: n }, (_, frame) => {
    const t = frame / fps;
    const s = schedule({ persons: 1, wantFace: false, loadMs: 10, forcePose: false, sinceFace: t - lastFace, sincePose: t - lastPose, ...o });
    if (s.face) lastFace = t;
    if (s.pose) lastPose = t;
    return s;
  });
};

describe("scheduler", () => {
  it("runs pose every 12th frame for one person with a hand up, every 6th while watching or with nobody, every 2nd for several", () => {
    expect(run(24).filter((s) => s.pose)).toHaveLength(2);
    expect(run(24, { watching: true }).filter((s) => s.pose)).toHaveLength(4);
    expect(run(24, { persons: 0 }).filter((s) => s.pose)).toHaveLength(4);
    expect(run(24, { persons: 2 }).filter((s) => s.pose)).toHaveLength(12);
  });

  it("never leaves one person without a pose for half of the person tracker's 1 s, even busy", () => {
    const poses = run(90, { loadMs: 50 }).flatMap((s, i) => (s.pose ? [i / 30] : []));
    for (let i = 1; i < poses.length; i++) expect(poses[i]! - poses[i - 1]!).toBeLessThan(0.5);
  });

  it("runs faces at ~5 Hz only when mouth activity is wanted and several people are in view", () => {
    expect(run(30, { persons: 2 }).some((s) => s.face)).toBe(false);
    expect(run(30, { persons: 1, wantFace: true }).some((s) => s.face)).toBe(false);
    expect(run(30, { persons: 2, wantFace: true }).filter((s) => s.face)).toHaveLength(5);
  });

  it("backs off pose and face under load, never below what forcePose demands", () => {
    expect(run(24, { persons: 2, loadMs: 50 }).filter((s) => s.pose).length).toBeLessThan(12);
    expect(run(24, { persons: 2, wantFace: true, loadMs: 50 }).filter((s) => s.face).length).toBeLessThan(4);
    expect(run(10, { loadMs: 80, forcePose: true }).every((s) => s.pose)).toBe(true);
  });

  it("keeps faces frequent enough for mouth activity when frames are dropped under load", () => {
    // 15 processed frames per second, busy: at least 3 face samples in every 1.5 s.
    const faces = run(60, { persons: 2, wantFace: true, loadMs: 50 }, 15).flatMap((s, i) => (s.face ? [i / 15] : []));
    expect(faces.length).toBeGreaterThanOrEqual(6);
    for (let i = 2; i < faces.length; i++) expect(faces[i]! - faces[i - 2]!).toBeLessThanOrEqual(1.5);
  });
});

it("runs pose every 2nd frame while a presenter is far away", () => {
  expect(run(12, { far: true }).filter((s) => s.pose)).toHaveLength(6);
});

it("keeps pose gaps below the swipe detector's maxGap while far away, even busy at low frame rates", () => {
  for (const fps of [10, 15, 20, 30]) {
    const poses = run(fps * 3, { far: true, loadMs: 50 }, fps).flatMap((s, i) => (s.pose ? [i / fps] : []));
    for (let i = 1; i < poses.length; i++) expect(poses[i]! - poses[i - 1]!).toBeLessThan(0.2);
  }
});

describe("LoadMeter", () => {
  it("averages the model time per analysed frame, without adding stale pose times on every request", () => {
    const m = new LoadMeter();
    // Hands 12 ms on every frame, pose 30 ms on every 6th; needs() asks twice per result.
    for (let r = 1; r <= 300; r++) {
      const ms = 12 + (r % 6 === 0 ? 30 : 0);
      m.observe(r, ms);
      m.observe(r, ms);
    }
    expect(m.ms).toBeGreaterThan(14);
    expect(m.ms).toBeLessThan(20);
    expect(m.ms).toBeLessThan(LOAD_BUDGET_MS); // not "busy"
  });

  it("only moves when a new result arrived", () => {
    const m = new LoadMeter();
    m.observe(1, 20);
    const once = m.ms;
    for (let i = 0; i < 10; i++) m.observe(1, 20);
    expect(m.ms).toBe(once);
  });
});
