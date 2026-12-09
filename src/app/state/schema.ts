// Persisted settings. Every field falls back to its default on its own when the stored value is
// missing or invalid, so an old or hand-edited settings.json never breaks the app.
import { z } from "zod";
import { clampRect } from "../../core/zone/Zone.ts";
import { DEFAULT_SWIPE_PARAMS, SWIPE_PARAM_RANGES, type SwipeParams } from "../../core/swipe/params.ts";

export const SETTINGS_VERSION = 4;

const swipeShape = Object.fromEntries(
  (Object.keys(DEFAULT_SWIPE_PARAMS) as (keyof SwipeParams)[]).map((k) => [
    k,
    z.number().min(SWIPE_PARAM_RANGES[k].min).max(SWIPE_PARAM_RANGES[k].max).catch(DEFAULT_SWIPE_PARAMS[k]),
  ]),
) as { [K in keyof SwipeParams]: z.ZodCatch<z.ZodNumber> };

/**
 * Normalised rectangle in source-frame coordinates (unmirrored), 0..1. Values slightly outside
 * (rounding, hand edits) are pulled back into the frame instead of dropping the whole zone.
 */
export const zoneSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).transform(clampRect);
export type Zone = z.infer<typeof zoneSchema>;

export const RESOLUTIONS = ["320x240", "640x480", "1280x720"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

/**
 * maxSlope 0.75 ≈ 37°, 1.0 = 45°, 1.3 ≈ 52° of tilt allowed. No preset limits speed or straightness:
 * those only come from a calibration that compared the presenter's swipes with their talking.
 */
export const SENSITIVITY_PRESETS = {
  low: { distance: 3.0, window: 0.45, maxSlope: 0.75, minSpeed: 0, minStraightness: 0 },
  normal: { distance: 2.5, window: 0.5, maxSlope: 1.0, minSpeed: 0, minStraightness: 0 },
  high: { distance: 2.0, window: 0.6, maxSlope: 1.3, minSpeed: 0, minStraightness: 0 },
} as const;
export type Sensitivity = keyof typeof SENSITIVITY_PRESETS | "custom";

export const settingsSchema = z.object({
  version: z.literal(SETTINGS_VERSION).catch(SETTINGS_VERSION),
  firstRunDone: z.boolean().catch(false),
  language: z.enum(["system", "de", "en"]).catch("system"),

  preferredHand: z.enum(["left", "right", "either"]).catch("either"),
  /** false: swipe left = next (like a phone). true: swipe right = next. */
  reverse: z.boolean().catch(false),
  sensitivity: z.enum(["low", "normal", "high", "custom"]).catch("normal"),
  swipe: z.object(swipeShape).catch({ ...DEFAULT_SWIPE_PARAMS }),
  /** The last custom (calibrated) values, kept while a preset is chosen so they can be picked again. */
  customSwipe: z.object(swipeShape).nullable().catch(null),
  keyMapping: z.enum(["arrows", "page"]).catch("arrows"),
  /** Help for presenters far from the camera (MHR03/MHR04). */
  farAssist: z.boolean().catch(true),
  /** Only swipes with stretched fingers count (a fist, a pointing finger or a clicker do not). */
  openHand: z.boolean().catch(true),
  /** Short tone when a slide changes. */
  sound: z.boolean().catch(false),
  /** Turn the camera off after this many minutes without anyone in view (0 = never). */
  autoPauseMinutes: z.union([z.literal(0), z.literal(5), z.literal(10), z.literal(20)]).catch(10),

  camera: z
    .object({
      deviceId: z.string().nullable().catch(null),
      resolution: z.enum(RESOLUTIONS).catch("640x480"),
    })
    .catch({ deviceId: null, resolution: "640x480" }),

  /**
   * How many people are looked for. Fewer is faster: the models stop searching once that many are
   * tracked. 1 = a single presenter, others in the picture are ignored.
   */
  maxPeople: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).catch(1),

  speaker: z
    .object({
      mode: z.enum(["manual", "auto"]).catch("manual"),
      autoSignal: z.enum(["mouth", "movement", "both"]).catch("both"),
    })
    .catch({ mode: "manual", autoSignal: "both" }),

  /** Presenter zone from calibration (MHR01/MHR08); null = whole frame. */
  zone: zoneSchema.nullable().catch(null),

  pauseShortcut: z.string().max(64).catch("CmdOrCtrl+Alt+P"),
  pill: z
    .object({
      /** Live camera in the presenting bar: none, a small thumbnail, or a large view with the hand overlay. */
      camera: z.enum(["off", "small", "large"]).catch("large"),
      /** Presenting starts with the bar shown, or hidden (the menu-bar / tray icon shows it). */
      start: z.enum(["bar", "hidden"]).catch("bar"),
    })
    .catch({ camera: "large", start: "bar" }),
  /** How often each hint was shown / completed (hint system). */
  hints: z.record(z.string(), z.number().int().min(0)).catch({}),

  dev: z
    .object({
      unlocked: z.boolean().catch(false),
      dryRun: z.boolean().catch(false),
      showEvents: z.boolean().catch(true),
      /** Smooth palm positions (One Euro filter) before swipe detection; for comparing with recordings. */
      smoothing: z.boolean().catch(false),
      /**
       * Show the analysed frames instead of the live video, so the skeleton never trails the hand
       * (the picture is a few hundredths of a second later instead).
       */
      syncedVideo: z.boolean().catch(true),
      /**
       * With one person in view, the hand model looks for one hand until the pose shows a second
       * one raised (half the hand model's time; a second hand is found up to ~0.4 s later). Off by
       * default: tracking only from the last frame loses a fast hand far more often (at 15 fps 12
       * of 30 frames of a swipe found instead of 30), which cut practice swipes in two.
       */
      oneHand: z.boolean().catch(false),
    })
    .catch({ unlocked: false, dryRun: false, showEvents: true, smoothing: false, syncedVideo: true, oneHand: false }),
});

export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = settingsSchema.parse({});

/**
 * Version 1 stored the prototype's ~31° swipe angle with every preset; version 2 allows more tilt.
 * Presets get their new angle; custom (calibrated) values are left alone.
 * Version 3 turns on "only with an open hand": it was off by default before, so a stored `false`
 * is almost always the old default and not a choice.
 * Version 4: "Detected people" defaults to 1 (only me), and the one-hand search is off. A stored 4
 * and a stored `oneHand: true` are the old defaults, so they change once; 2 and 3 were chosen.
 */
function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  let out = raw;
  if ((out.version ?? 1) === 1) {
    const swipe = out.swipe as Record<string, unknown> | undefined;
    const preset = SENSITIVITY_PRESETS[out.sensitivity as keyof typeof SENSITIVITY_PRESETS];
    out = swipe && preset && swipe.maxSlope === 0.6 ? { ...out, swipe: { ...swipe, maxSlope: preset.maxSlope } } : out;
    out = { ...out, version: 2 };
  }
  if (out.version === 2) out = { ...out, openHand: true, version: 3 };
  if (out.version === 3) {
    const dev = out.dev && typeof out.dev === "object" ? { ...(out.dev as Record<string, unknown>), oneHand: false } : out.dev;
    out = { ...out, ...(out.maxPeople === 4 ? { maxPeople: 1 } : {}), ...(dev ? { dev } : {}), version: 4 };
  }
  return out;
}

/** Parses stored data; anything unusable becomes the default. */
export function parseSettings(raw: unknown): Settings {
  const r = settingsSchema.safeParse(raw && typeof raw === "object" ? migrate(raw as Record<string, unknown>) : {});
  if (!r.success) return DEFAULT_SETTINGS;
  // Stored before customSwipe existed: the current values are the custom ones.
  if (r.data.sensitivity === "custom" && !r.data.customSwipe) return { ...r.data, customSwipe: { ...r.data.swipe } };
  return r.data;
}

/** Which preset the current swipe parameters correspond to. */
export function sensitivityOf(swipe: SwipeParams): Sensitivity {
  for (const [name, p] of Object.entries(SENSITIVITY_PRESETS)) {
    if ((Object.keys(p) as (keyof typeof p)[]).every((k) => swipe[k] === p[k])) return name as Sensitivity;
  }
  return "custom";
}

export function parseResolution(r: Resolution): { width: number; height: number } {
  const [w, h] = r.split("x").map(Number);
  return { width: w!, height: h! };
}
