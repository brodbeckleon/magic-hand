import { atWidth, FAR_SHOULDER_PX, HandRatio, poseHand, shoulderPx, SMALL_HAND_PX, wristCrop } from "../far/wrist.ts";
import { handFeatures, isHandOpen } from "../features.ts";
import { HandSmoother } from "../filter/OneEuro.ts";
import { MotionEnergy, MouthActivity } from "../speaker/activity.ts";
import { Arbiter, type AutoSignal, type SpeakerMode, type SwitchReason } from "../speaker/Arbiter.ts";
import { ClaimDetector } from "../speaker/ClaimDetector.ts";
import { HandLock, LOCK_PROGRESS, type SideEvent } from "../swipe/HandLock.ts";
import { DEFAULT_SWIPE_PARAMS, type SwipeParams } from "../swipe/params.ts";
import { SwipeDetector, type HistoryEntry } from "../swipe/SwipeDetector.ts";
import { HandAssociator } from "../tracking/associate.ts";
import { HandTracker, type HandTrack } from "../tracking/HandTracker.ts";
import { PersonTracker, type PersonTrack } from "../tracking/PersonTracker.ts";
import type { Command, FrameObs, Hand, HandObs, PreferredHand, Side } from "../types.ts";
import type { Rect } from "../zone/Zone.ts";

export interface PipelineSettings {
  swipe: SwipeParams;
  /** Swap directions: swipe right = next slide. */
  reverse: boolean;
  preferredHand: PreferredHand;
  speaker?: { mode: SpeakerMode; autoSignal: AutoSignal };
  /** Far away (MHR03/MHR04): hand model on wrist crops, pose wrists when no hand is found. */
  farAssist?: boolean;
  /** Only swipes made with an open hand (fingers stretched) change slides (MHR07). */
  openHand?: boolean;
  /** Smooth palm positions (One Euro filter) before swipe detection. */
  smoothing?: boolean;
  /** At most this many people are tracked: the largest in the picture (closest to the camera). */
  maxPeople?: number;
}

export const DEFAULT_PIPELINE_SETTINGS: PipelineSettings = {
  swipe: { ...DEFAULT_SWIPE_PARAMS },
  reverse: false,
  preferredHand: "either",
  speaker: { mode: "manual", autoSignal: "both" },
  farAssist: true,
  openHand: false,
  smoothing: false,
  maxPeople: 4,
};

/**
 * Share of a swipe's frames in which the hand must look open. Not every frame: fast movement blurs
 * the fingers, so single frames often look curled.
 */
export const OPEN_SHARE = 0.6;
/** How long hand shapes are kept (longer than the longest swipe window). */
const SHAPE_KEEP_S = 2;

/** Person id used while no pose data is available (one presenter, like the prototype). */
export const SOLO = 0;

/**
 * "Almost a swipe": the movement reached this share of the swipe distance, then stopped without
 * triggering (too slow or too short). A guess, not tuned on real recordings yet.
 */
export const WEAK_SHARE = 0.6;
/** The movement counts as stopped once its progress fell below this share again. */
const WEAK_SETTLED = 0.25;
/** At most one "almost a swipe" / "other hand" explanation per this many seconds. */
export const EXPLAIN_EVERY_S = 3;
/** Events that only explain a movement to the user; they decide nothing (the prototype has none). */
export const EXPLANATIONS: ReadonlySet<string> = new Set(["ignored_weak", "ignored_other_hand", "ignored_uncalibrated"]);

export type PipelineEvent =
  | { type: "calibrated"; t: number; side: Side; person: number }
  | {
      type: "trigger";
      t: number;
      side: Side;
      person: number;
      command: Command;
      /** Direction the hand moved in the mirrored view. */
      swipe: "left" | "right";
      /** Swipe distance in hand lengths, negative = to the left. */
      distance: number;
      /** When the movement started (for the reaction time). */
      onset: number;
    }
  | { type: "ignored_dir" | "ignored_return" | "ignored_windup" | "ignored_not_speaker" | "ignored_closed"; t: number; side: Side; person: number }
  /** The speaker's movement reached WEAK_SHARE of a swipe and stopped (too slow / too short). */
  | { type: "ignored_weak"; t: number; side: Side; person: number }
  /** The speaker made a swipe-sized movement with the hand that is not the preferred one. */
  | { type: "ignored_other_hand"; t: number; side: Side; person: number }
  /** A swipe before gestures were armed (nobody held a hand still yet): says how to arm. */
  | { type: "ignored_uncalibrated"; t: number; side: Side; person: number }
  | { type: "speaker"; t: number; person: number | null; reason: SwitchReason };

export interface HandView {
  id: number;
  obs: HandObs;
  hand: Hand;
  side: Side;
  person: number;
  /** May trigger: preferred hand and (with several people) belongs to the speaker. */
  allowed: boolean;
  /** 0..1 progress of a palm claim with this hand. */
  claim: number;
}

export interface PersonView {
  /** Raw id (log, recordings). */
  id: number;
  /** Number shown to people (1..maxPeople), null until confirmed. */
  slot: number | null;
  /** Seen on at least two pose frames: drawn and counted (a one-frame phantom is not). */
  confirmed: boolean;
  box: Rect;
  active: boolean;
  /** Normalised activity score (automatic mode), 0..1. */
  score: number | null;
  mouth: number | null;
  motion: number;
  claim: number;
  age: number;
  /** Far from the camera (small in the picture). */
  far: boolean;
}

/** What the overlay needs to draw one frame. */
export interface PipelineSnapshot {
  t: number;
  width: number;
  height: number;
  hands: HandView[];
  persons: PersonView[];
  /** Person allowed to change slides (SOLO without pose data, null: nobody yet). */
  speaker: number | null;
  calibrated: boolean;
  calibProgress: number;
  progress: number;
  trail: readonly HistoryEntry[];
  blocked: boolean;
  returnRemaining: number;
  activeSide: Side;
  lockedSide: Side | null;
  /** Where to run the hand model on enlarged crops next frame (far presenter, hand missing/small). */
  wristCrops: Rect[];
  /** Palms estimated from the pose (no hand landmarks), mirrored pixels. */
  poseHands: { person: number; side: Side; hand: Hand }[];
}

interface PersonState {
  lock: HandLock;
  mouth: MouthActivity;
  motion: MotionEnergy;
  ratio: HandRatio;
  /** Where each side's position came from last frame (switching sources restarts the swipe). */
  source: Record<Side, "hand" | "pose" | null>;
  /** Recent hand shapes per side: open or not; null = no finger landmarks (palm from the pose). */
  shapes: Record<Side, { t: number; open: boolean | null }[]>;
  smooth: Record<Side, HandSmoother>;
  /** The current movement reached WEAK_SHARE of a swipe (watching whether it stops short). */
  weak: Record<Side, boolean>;
  /** Recent palm positions of a hand that may not trigger (preferred hand set to the other one). */
  other: Record<Side, HistoryEntry[]>;
}

/**
 * Pure per-frame gesture processing: observations in, events and a drawable snapshot out.
 * Depends only on its inputs (time comes from the frame), so recordings replay identically.
 *
 * Without pose data every hand belongs to one presenter (SOLO), exactly like the prototype. With
 * people tracked, each person has their own hand detectors and the Arbiter decides who may change
 * slides; swipes of others are reported as ignored_not_speaker.
 *
 * Calibration (MHR01) arms the system as a whole: once armed, people who join are armed too, but
 * only the speaker's swipes count.
 */
export class GesturePipeline {
  settings: PipelineSettings;
  readonly tracker = new HandTracker();
  readonly persons = new PersonTracker();
  readonly associator = new HandAssociator();
  readonly arbiter = new Arbiter();
  private people = new Map<number, PersonState>();
  private claims = new Map<number, ClaimDetector>();
  private armed = false;
  private lastPersons: PersonTrack[] = [];
  private lastWeakAt = -Infinity;
  private lastOtherAt = -Infinity;
  /**
   * Before arming: per person, detectors that are armed from the start and only notice that a
   * movement would have been a swipe, to explain how to arm instead of doing nothing. They never
   * trigger anything.
   */
  private unarmed = new Map<number, Record<Side, SwipeDetector>>();
  private lastUnarmedAt = -Infinity;

  constructor(settings: PipelineSettings = DEFAULT_PIPELINE_SETTINGS) {
    this.settings = { ...DEFAULT_PIPELINE_SETTINGS, ...settings, swipe: { ...settings.swipe } };
    this.persons.setMaxSlots(this.settings.maxPeople ?? 4);
  }

  /** A swipe is held back (wind-up check): the next frames decide it, so keep analysing. */
  get pending(): boolean {
    for (const st of this.people.values()) if (st.lock.holding) return true;
    return false;
  }

  /** The hand detectors of the presenter shown in the UI. */
  get lock(): HandLock {
    return this.state(this.arbiter.active ?? this.lastPersons[0]?.id ?? SOLO).lock;
  }

  updateSettings(patch: Partial<PipelineSettings>): void {
    this.settings = { ...this.settings, ...patch, swipe: { ...this.settings.swipe, ...patch.swipe } };
    this.persons.setMaxSlots(this.settings.maxPeople ?? 4);
    for (const p of this.people.values()) {
      p.lock.setParams(this.settings.swipe);
      p.lock.setPreferred(this.settings.preferredHand);
      if (patch.swipe) p.smooth = { left: this.smoother(), right: this.smoother() };
    }
    if (patch.swipe) this.unarmed.clear(); // rebuilt with the new parameters
  }

  resetCalibration(): void {
    this.armed = false;
    this.people.clear();
    this.claims.clear();
    this.tracker.reset();
    this.persons.reset();
    this.associator.reset();
    this.arbiter.reset();
    this.lastPersons = [];
    this.unarmed.clear();
  }

  /** `paused`: draw the hands but do not detect gestures (prototype key p). */
  step(input: FrameObs, paused = false): { events: PipelineEvent[]; snapshot: PipelineSnapshot } {
    const frame = limitPeople(input, this.settings.maxPeople ?? 4);
    const { t, width, height } = frame;
    const aspect = width / height;
    const features = frame.hands.map((obs) => handFeatures(obs.landmarks, width, height));
    const tracks = this.tracker.update(t, frame.hands, features);

    // People (only on frames where the pose model ran).
    if (frame.poses) {
      const hadPersons = this.lastPersons.length > 0;
      this.lastPersons = this.persons.update(t, frame.poses, aspect);
      this.associator.update(tracks, this.lastPersons, aspect, (id) => this.tracker.has(id));
      if (!hadPersons && this.lastPersons.length) this.handOverSolo(tracks, aspect);
      for (const p of this.lastPersons) {
        const st = this.state(p.id);
        if (p.poseIndex !== null) {
          st.motion.update(t, p.pose, p.shoulder);
          const face = frame.faces?.[p.poseIndex];
          if (face) st.mouth.update(t, face);
        }
      }
      for (const id of [...this.people.keys()]) {
        if (id !== SOLO && !this.lastPersons.some((p) => p.id === id) && id !== this.arbiter.active) this.people.delete(id);
      }
    }
    const persons = this.lastPersons;

    // Which person and side each hand belongs to.
    const assigned = tracks.map((tr) => ({ tr, ...this.ownerOf(tr, persons, aspect) }));
    const byPerson = new Map<number, Partial<Record<Side, Hand>>>();
    const openBy = new Map<number, Partial<Record<Side, boolean>>>();
    for (const a of assigned) {
      const m = byPerson.get(a.person) ?? {};
      m[a.side] = a.tr.hand;
      byPerson.set(a.person, m);
      if (this.settings.openHand) openBy.set(a.person, { ...openBy.get(a.person), [a.side]: isHandOpen(a.tr.obs.landmarks, aspect) });
    }

    // Far away: learn each person's hand size, and fall back to the pose wrists where no hand is found.
    const poseHands: PipelineSnapshot["poseHands"] = [];
    const farIds = new Set<number>();
    for (const p of persons) {
      const sh = shoulderPx(p.pose, width, height);
      if (sh === null) continue;
      if (sh < atWidth(FAR_SHOULDER_PX, width)) farIds.add(p.id);
      const st = this.state(p.id);
      if (frame.poses && p.poseIndex !== null) {
        for (const a of assigned) if (a.person === p.id) st.ratio.observe(a.tr.hand.scale, sh);
      }
      if (!this.settings.farAssist || !farIds.has(p.id) || !frame.poses || p.poseIndex === null) continue;
      const m = byPerson.get(p.id) ?? {};
      for (const side of ["left", "right"] as const) {
        if (m[side]) continue;
        const h = poseHand(p.pose, side, width, height, st.ratio.value);
        if (!h) continue;
        m[side] = h;
        poseHands.push({ person: p.id, side, hand: h });
      }
      byPerson.set(p.id, m);
    }

    const events: PipelineEvent[] = [];

    // Palm claims ("raise an open hand to take over").
    const claimed = new Map<number, number>(); // person -> claim start
    // Only for hands that are gone: one missed frame must not restart a claim.
    for (const id of [...this.claims.keys()]) if (!this.tracker.has(id)) this.claims.delete(id);
    const claimProgress = new Map<number, number>();
    for (const a of assigned) {
      const c = this.claims.get(a.tr.id) ?? new ClaimDetector();
      this.claims.set(a.tr.id, c);
      const start = c.startedAt;
      if (!paused && c.update(t, a.tr.obs.landmarks, a.tr.hand, aspect)) claimed.set(a.person, start ?? t);
      claimProgress.set(a.tr.id, c.progress);
    }

    // Speaker arbitration (only meaningful once people are tracked).
    if (!paused && persons.length) {
      const sp = this.settings.speaker ?? DEFAULT_PIPELINE_SETTINGS.speaker!;
      const change = this.arbiter.update(
        t,
        persons.map((p) => {
          const st = this.state(p.id);
          return {
            id: p.id,
            present: t - p.lastSeen < 0.5,
            claimed: claimed.has(p.id),
            claimStart: claimed.get(p.id) ?? null,
            mouth: st.mouth.score(t),
            motion: st.motion.value,
            midSwipe: [st.lock.detectors.left, st.lock.detectors.right].some((d) => Math.abs(d.progress) > LOCK_PROGRESS),
          };
        }),
        sp.mode,
        sp.autoSignal,
      );
      if (change) {
        events.push({ type: "speaker", t, person: change.id, reason: change.reason });
      }
    }
    // A completed claim also arms the system (it is a deliberate hold, like calibrating).
    if (!paused && claimed.size && !this.armed) {
      this.armed = true;
      const [person] = claimed.keys();
      events.push({ type: "calibrated", t, side: "right", person: person! });
    }
    let speaker = persons.length ? this.arbiter.active : SOLO;

    if (!paused) {
      // Not armed yet: a swipe changes nothing, but is explained (before this frame may arm).
      if (!this.armed) this.explainUnarmed(t, byPerson, events);
      else if (this.unarmed.size) this.unarmed.clear();
      for (const [person, hands] of byPerson) {
        const st = this.state(person);
        if (this.armed && !st.lock.calibrated) st.lock.forceCalibrated(t);
        for (const side of ["left", "right"] as const) {
          const src = !hands[side] ? null : poseHands.some((ph) => ph.person === person && ph.side === side) ? "pose" : "hand";
          if (src && st.source[side] && src !== st.source[side]) {
            st.lock.detectors[side].clearHistory();
            st.smooth[side].reset();
          }
          if (src) st.source[side] = src;
          if (this.settings.openHand && src) {
            const shapes = st.shapes[side];
            shapes.push({ t, open: src === "hand" ? (openBy.get(person)?.[side] ?? false) : null });
            while (shapes.length && shapes[0]!.t < t - SHAPE_KEEP_S) shapes.shift();
          }
        }
        const fed = this.settings.smoothing ? smoothed(st, t, hands) : hands;
        const sidesWithEvents = new Set<Side>();
        speaker = this.handleLock(st.lock.update(t, fed), { t, person, st, persons, speaker, events, sidesWithEvents });
        if (person === speaker) this.explain(st, t, person, hands, sidesWithEvents, events);
      }
      // Hands of people that left the frame: let their detectors notice the gap. A swipe held back
      // by the wind-up check is released here if the hand left before the hold ended.
      for (const [person, st] of this.people) {
        if (byPerson.has(person)) continue;
        speaker = this.handleLock(st.lock.update(t, {}), { t, person, st, persons, speaker, events, sidesWithEvents: new Set() });
        st.weak = { left: false, right: false };
        st.other = { left: [], right: [] };
      }
    }

    const shown = this.state(speaker ?? persons[0]?.id ?? SOLO).lock;
    const det = shown.primary;
    return {
      events,
      snapshot: {
        t, width, height,
        hands: assigned.map((a) => ({
          id: a.tr.id, obs: a.tr.obs, hand: a.tr.hand, side: a.side, person: a.person,
          allowed: shown.isAllowed(a.side) && (a.person === speaker),
          claim: claimProgress.get(a.tr.id) ?? 0,
        })),
        persons: persons.map((p) => {
          const st = this.state(p.id);
          return {
            id: p.id, slot: p.slot, confirmed: p.hits >= 2, box: p.box, active: p.id === speaker, score: this.arbiter.scores.get(p.id) ?? null,
            mouth: st.mouth.score(t), motion: st.motion.value, age: t - p.firstSeen, far: farIds.has(p.id),
            claim: Math.max(0, ...assigned.filter((a) => a.person === p.id).map((a) => claimProgress.get(a.tr.id) ?? 0)),
          };
        }),
        speaker,
        calibrated: this.armed || shown.calibrated,
        calibProgress: this.armed ? 0 : Math.max(...[...this.people.values()].map((p) => p.lock.primary.calibProgress(t)), det.calibProgress(t)),
        progress: det.progress,
        trail: det.history.slice(), // the detector changes its history in place
        blocked: det.isBlocked(t),
        returnRemaining: det.returnRemaining(t),
        activeSide: det === shown.detectors.left ? "left" : "right",
        lockedSide: shown.locked,
        wristCrops: this.wristCrops(persons, assigned, farIds, speaker, width, height),
        poseHands,
      },
    };
  }

  /**
   * Turns one person's swipe events into pipeline events: arming, speaker checks, open hand,
   * direction. Returns the speaker (a swipe may give control to someone when nobody has it).
   */
  private handleLock(
    sideEvents: readonly SideEvent[],
    c: { t: number; person: number; st: PersonState; persons: readonly PersonTrack[]; speaker: number | null; events: PipelineEvent[]; sidesWithEvents: Set<Side> },
  ): number | null {
    const { t, person, st, persons, events, sidesWithEvents } = c;
    let { speaker } = c;
    for (const { side, event, detector, onset = detector.onset, lastDx = detector.lastDx } of sideEvents) {
      sidesWithEvents.add(side);
      if (event === "calibrated") {
        if (this.armed) continue;
        this.armed = true;
        events.push({ type: "calibrated", t, side, person });
        // Whoever arms gesture control gets it if nobody has it yet.
        const granted = persons.length ? this.arbiter.grant(person, t) : null;
        if (granted) {
          speaker = person;
          events.push({ type: "speaker", t, person, reason: granted.reason });
        }
      } else if (event === "next" || event === "prev") {
        if (person !== speaker) {
          // Nobody has control (e.g. the speaker left): whoever swipes first gets it.
          const granted = speaker === null ? this.arbiter.grant(person, t, "swipe") : null;
          if (!granted) {
            events.push({ type: "ignored_not_speaker", t, side, person });
            continue;
          }
          speaker = person;
          events.push({ type: "speaker", t, person, reason: granted.reason });
        }
        if (this.settings.openHand && !madeOpen(st.shapes[side], onset, t)) {
          events.push({ type: "ignored_closed", t, side, person });
          continue;
        }
        const command: Command = this.settings.reverse ? (event === "next" ? "prev" : "next") : event;
        events.push({
          type: "trigger", t, side, person, command,
          swipe: lastDx < 0 ? "left" : "right",
          distance: lastDx,
          onset,
        });
      } else {
        events.push({ type: event, t, side, person });
      }
    }
    return speaker;
  }

  /**
   * Explains movements that changed nothing although they were meant to (at most every
   * EXPLAIN_EVERY_S): a swipe that stopped short, or a swipe with the hand that may not trigger.
   */
  private explain(st: PersonState, t: number, person: number, hands: Partial<Record<Side, Hand>>, sidesWithEvents: Set<Side>, events: PipelineEvent[]): void {
    const { lock } = st;
    const p = this.settings.swipe;
    for (const side of ["left", "right"] as const) {
      const det = lock.detectors[side];
      // Anything that already explained or ended the movement (a trigger, also one held back for
      // the wind-up check, an ignored swipe) and the return period do not count.
      if (sidesWithEvents.has(side) || lock.holding || !det.calibrated || det.isReturning(t) || det.isBlocked(t)) {
        st.weak[side] = false;
      } else if (Math.abs(det.progress) >= WEAK_SHARE) {
        st.weak[side] = true;
      } else if (st.weak[side] && Math.abs(det.progress) < WEAK_SETTLED) {
        st.weak[side] = false;
        if (t - this.lastWeakAt >= EXPLAIN_EVERY_S) {
          this.lastWeakAt = t;
          events.push({ type: "ignored_weak", t, side, person });
        }
      }

      const trail = st.other[side];
      const h = hands[side];
      if (lock.isAllowed(side) || !h || !lock.calibrated) {
        trail.length = 0;
        continue;
      }
      trail.push({ t, hand: h });
      while (trail.length && trail[0]!.t < t - p.window) trail.shift();
      if (Math.abs(h.cx - trail[0]!.hand.cx) >= WEAK_SHARE * p.distance * h.scale && t - this.lastOtherAt >= EXPLAIN_EVERY_S) {
        this.lastOtherAt = t;
        trail.length = 0;
        events.push({ type: "ignored_other_hand", t, side, person });
      }
    }
  }

  /**
   * A swipe-sized movement before arming: "ignored_uncalibrated", at most every EXPLAIN_EVERY_S.
   * Uses the same swipe rules as after arming, so only what would have changed a slide counts.
   */
  private explainUnarmed(t: number, byPerson: Map<number, Partial<Record<Side, Hand>>>, events: PipelineEvent[]): void {
    for (const id of [...this.unarmed.keys()]) if (!byPerson.has(id)) this.unarmed.delete(id);
    for (const [person, hands] of byPerson) {
      let dets = this.unarmed.get(person);
      if (!dets) {
        dets = { left: this.shadowDetector(), right: this.shadowDetector() };
        this.unarmed.set(person, dets);
      }
      for (const side of ["left", "right"] as const) {
        const ev = dets[side].update(t, hands[side] ?? null);
        if ((ev === "next" || ev === "prev") && t - this.lastUnarmedAt >= EXPLAIN_EVERY_S) {
          this.lastUnarmedAt = t;
          events.push({ type: "ignored_uncalibrated", t, side, person });
        }
      }
    }
  }

  private shadowDetector(): SwipeDetector {
    const d = new SwipeDetector(this.settings.swipe);
    d.forceCalibrated(-Infinity);
    return d;
  }

  /** Crops for the next frame: the speaker's (or only person's) wrists if far and the hand is missing or tiny. */
  private wristCrops(persons: readonly PersonTrack[], assigned: { tr: HandTrack; person: number; side: Side }[],
    farIds: Set<number>, speaker: number | null, width: number, height: number): Rect[] {
    if (!this.settings.farAssist) return [];
    const target = persons.length === 1 ? persons[0] : persons.find((p) => p.id === speaker);
    if (!target || !farIds.has(target.id)) return [];
    const ratio = this.state(target.id).ratio.value;
    const out: Rect[] = [];
    for (const side of ["left", "right"] as const) {
      const real = assigned.find((a) => a.person === target.id && a.side === side);
      // A hand the crop itself found keeps its crop: the full-frame pass would lose it again, and
      // switching between crop and pose hands every frame clears the swipe history.
      if (real && !real.tr.obs.fromCrop && real.tr.hand.scale >= atWidth(SMALL_HAND_PX, width)) continue;
      const crop = wristCrop(target.pose, side, width, height, ratio);
      if (crop) out.push(crop);
    }
    return out;
  }

  /**
   * Hands seen before the pose model found anyone were tracked as SOLO. When people appear, those
   * detectors (calibration progress, a swipe in flight) move to the person the hands belong to.
   */
  private handOverSolo(tracks: readonly HandTrack[], aspect: number): void {
    const solo = this.people.get(SOLO);
    if (!solo) return;
    this.people.delete(SOLO);
    const owner = tracks.length ? this.ownerOf(tracks[0]!, this.lastPersons, aspect).person : this.lastPersons[0]!.id;
    if (!this.people.has(owner)) this.people.set(owner, solo);
  }

  private smoother(): HandSmoother {
    return new HandSmoother(this.settings.swipe.maxGap, this.settings.swipe.maxJump);
  }

  private state(person: number): PersonState {
    let st = this.people.get(person);
    if (!st) {
      st = { lock: new HandLock(this.settings.preferredHand, this.settings.swipe), mouth: new MouthActivity(), motion: new MotionEnergy(), ratio: new HandRatio(), source: { left: null, right: null }, shapes: { left: [], right: [] }, smooth: { left: this.smoother(), right: this.smoother() }, weak: { left: false, right: false }, other: { left: [], right: [] } };
      this.people.set(person, st);
    }
    return st;
  }

  /** Person and anatomical side of a hand: pose binding if known, otherwise the best guess. */
  private ownerOf(tr: HandTrack, persons: readonly PersonTrack[], aspect: number): { person: number; side: Side } {
    const b = this.associator.binding(tr.id);
    if (b && persons.some((p) => p.id === b.personId)) return { person: b.personId, side: b.side };
    if (!persons.length) return { person: SOLO, side: tr.side };
    if (persons.length === 1) return { person: persons[0]!.id, side: tr.side };
    const w = tr.obs.landmarks[0]!;
    const nearest = [...persons].sort((a, b) =>
      Math.hypot((a.cx - w.x) * aspect, a.cy - w.y) - Math.hypot((b.cx - w.x) * aspect, b.cy - w.y))[0]!;
    return { person: nearest.id, side: tr.side };
  }
}

/**
 * Was the swipe from `onset` to `t` made with an open hand? Frames without finger landmarks (palm
 * estimated from the pose, far away) cannot tell and do not count; a swipe seen only that way passes.
 */
export function madeOpen(shapes: readonly { t: number; open: boolean | null }[], onset: number, t: number): boolean {
  const seen = shapes.filter((s) => s.t >= onset - 1e-6 && s.t <= t && s.open !== null);
  if (!seen.length) return true;
  return seen.filter((s) => s.open).length >= OPEN_SHARE * seen.length;
}

function smoothed(st: PersonState, t: number, hands: Partial<Record<Side, Hand>>): Partial<Record<Side, Hand>> {
  const out: Partial<Record<Side, Hand>> = {};
  for (const side of ["left", "right"] as const) {
    const h = hands[side];
    if (h) out[side] = st.smooth[side].apply(t, h);
  }
  return out;
}

/**
 * Keeps the `max` people with the widest shoulders in the picture (closest to the camera), and
 * their faces, which are matched to the poses by index.
 */
export function limitPeople(frame: FrameObs, max: number): FrameObs {
  const { poses, faces, width, height } = frame;
  if (!poses || poses.length <= max) return frame;
  const size = (i: number) => shoulderPx(poses[i]!, width, height) ?? 0;
  const keep = poses.map((_, i) => i).sort((a, b) => size(b) - size(a)).slice(0, max).sort((a, b) => a - b);
  return { ...frame, poses: keep.map((i) => poses[i]!), faces: faces && keep.map((i) => faces[i] ?? null) };
}
