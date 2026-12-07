import { DEFAULT_SETTINGS, parseSettings, sensitivityOf, SETTINGS_VERSION } from "../src/app/state/schema.ts";

describe("settings migration v1 -> v2 (swipe angle)", () => {
  it("presets get the new, more generous angle", () => {
    const s = parseSettings({ version: 1, sensitivity: "normal", swipe: { distance: 2.5, window: 0.5, maxSlope: 0.6 } });
    expect(s.swipe.maxSlope).toBe(1.0);
    expect(sensitivityOf(s.swipe)).toBe("normal");
    expect(s.version).toBe(SETTINGS_VERSION); // migrated all the way
  });

  it("custom (calibrated) values are kept", () => {
    const s = parseSettings({ version: 1, sensitivity: "custom", swipe: { distance: 2.1, window: 0.55, maxSlope: 0.6 } });
    expect(s.swipe.maxSlope).toBe(0.6);
  });

  it("defaults allow 45 degrees", () => {
    expect(DEFAULT_SETTINGS.swipe.maxSlope).toBe(1.0);
    expect(sensitivityOf(DEFAULT_SETTINGS.swipe)).toBe("normal");
  });
});

describe("settings migration v2 -> v3 (open hand)", () => {
  it("is on by default", () => {
    expect(DEFAULT_SETTINGS.openHand).toBe(true);
  });

  it("the old default (off) is switched on once", () => {
    expect(parseSettings({ version: 2, openHand: false }).openHand).toBe(true);
    expect(parseSettings({ version: 1, openHand: false }).openHand).toBe(true);
  });

  it("turning it off after the update sticks", () => {
    expect(parseSettings({ version: 3, openHand: false }).openHand).toBe(false);
  });
});

describe("settings migration v3 -> v4 (only me, one-hand search off)", () => {
  it("new installs detect only one person and search the whole picture for hands", () => {
    expect(DEFAULT_SETTINGS.maxPeople).toBe(1);
    expect(DEFAULT_SETTINGS.dev.oneHand).toBe(false);
    expect(DEFAULT_SETTINGS.version).toBe(4);
  });

  it("the old defaults change once: 4 people becomes only me, the one-hand search goes off", () => {
    const s = parseSettings({ version: 3, maxPeople: 4, dev: { unlocked: true, oneHand: true } });
    expect(s.maxPeople).toBe(1);
    expect(s.dev).toMatchObject({ unlocked: true, oneHand: false });
  });

  it("2 or 3 people were a choice and stay", () => {
    expect(parseSettings({ version: 3, maxPeople: 2 }).maxPeople).toBe(2);
    expect(parseSettings({ version: 3, maxPeople: 3 }).maxPeople).toBe(3);
  });

  it("choosing 4 people or the one-hand search again after the update sticks", () => {
    const s = parseSettings({ version: 4, maxPeople: 4, dev: { oneHand: true } });
    expect(s.maxPeople).toBe(4);
    expect(s.dev.oneHand).toBe(true);
  });

  it("settings from before version 3 end up the same way", () => {
    expect(parseSettings({ version: 2, maxPeople: 4 }).maxPeople).toBe(1);
  });
});

describe("presenter zone", () => {
  it("a zone touching the edge survives saving (MHR08 zone must not silently disappear)", () => {
    const s = parseSettings({ zone: { x: -2.8e-17, y: 0.2, w: 0.1, h: 0.6 } });
    expect(s.zone).toEqual({ x: 0, y: 0.2, w: 0.1, h: 0.6 });
  });

  it("hand-edited zones outside the frame are pulled back in", () => {
    expect(parseSettings({ zone: { x: 0.98, y: 0, w: 0.5, h: 0.02 } }).zone).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.1 });
  });

  it("garbage still falls back to no zone", () => {
    expect(parseSettings({ zone: { x: "a" } }).zone).toBeNull();
  });
});

describe("presenting bar", () => {
  it("starts shown by default", () => {
    expect(DEFAULT_SETTINGS.pill).toEqual({ camera: "large", start: "bar" });
  });

  it("settings stored before the hidden bar existed keep their camera choice", () => {
    expect(parseSettings({ version: 3, pill: { camera: "small" } }).pill).toEqual({ camera: "small", start: "bar" });
  });

  it("an invalid start value falls back to the shown bar", () => {
    expect(parseSettings({ pill: { camera: "off", start: "gone" } }).pill).toEqual({ camera: "off", start: "bar" });
    expect(parseSettings({ pill: { camera: "off", start: "hidden" } }).pill.start).toBe("hidden");
  });
});
