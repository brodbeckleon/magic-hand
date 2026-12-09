import { AnimatePresence, motion } from "motion/react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { atGenerousBound, AUTOTUNE_BOUNDS, autotuneGroup, MIN_USABLE, type TunedParams } from "../../core/calibration/autotune.ts";
import { checkFraming, meanLuma, type Check } from "../../core/calibration/framingCheck.ts";
import { judgePracticeMove, MovementSegmenter, practiceDirection, type Movement } from "../../core/calibration/practice.ts";
import { TALK_MIN_SECONDS, TALK_SECONDS, TalkRecorder, talkTriggers, tuneAgainstTalk, type TalkRecording, type TalkTuneResult } from "../../core/calibration/talk.ts";
import type { SwipeParams } from "../../core/swipe/params.ts";
import type { Hand, PoseObs, PreferredHand, Side } from "../../core/types.ts";
import type { PipelineSnapshot } from "../../core/pipeline/GesturePipeline.ts";
import { proposeZone } from "../../core/zone/proposeZone.ts";
import type { Rect } from "../../core/zone/Zone.ts";
import { Icon } from "../design/Icon.tsx";
import { useEngineInstance } from "../engine/context.ts";
import { useFrame } from "../engine/frameContext.ts";
import { DirectionIllustration, HoldStillDemo, SwipeDemo } from "../screens/illustrations.tsx";
import { useSettings } from "../state/settings.ts";
import { useUi } from "../state/ui.ts";
import { SilhouetteGuide, ZoneEditor } from "./guides.tsx";
import { CheckRow, StepFrame, type Action, type StepNav } from "./StepFrame.tsx";

export type { StepNav };

/**
 * Movements of the hand that is currently in view, segmented into swipes. Only the hands of the
 * person who has the floor: with several people in view, someone else's hand must not count (one
 * presenter: always theirs).
 */
function useMovements(onMovement: (m: Movement) => void): void {
  const engine = useEngineInstance();
  const emit = useEffectEvent(onMovement);
  useEffect(() => {
    const seg = new MovementSegmenter();
    return engine.frames.subscribe((s) => {
      const hands = speakerHands(s);
      const view = hands.find((h) => h.side === s.activeSide) ?? hands[0];
      const m = seg.update(s.t, view ? view.hand : null);
      if (m) emit(m);
    });
  }, [engine]);
}

/** The hands of the person who has the floor (one presenter: always theirs). */
const speakerHands = (s: PipelineSnapshot) => (s.speaker === null ? s.hands : s.hands.filter((h) => h.person === s.speaker));

/** Steps that are done with the hands continue by themselves: the mouse is out of reach. */
const AUTO_NEXT_MS = 900;
/** The checks must stay green this long, so a hand that flickers into view does not count. */
const FRAMING_HOLD_MS = 1500;

/** Calls `next` once `ready` has held for `delay` ms; going back to not ready cancels it. */
function useAutoNext(ready: boolean, next: () => void, delay = AUTO_NEXT_MS): void {
  const go = useEffectEvent(next);
  useEffect(() => {
    if (!ready) return;
    const id = window.setTimeout(go, delay);
    return () => window.clearTimeout(id);
  }, [ready, delay]);
}

function AutoNextNote() {
  const { t } = useTranslation();
  return (
    <p className="ok-note" data-testid="auto-next">
      <Icon name="check" size={18} /> {t("wizard.autoNext")}
    </p>
  );
}

// ---------------------------------------------------------------------------------------------
export function WelcomeStep({ nav, onSkipAll }: { nav: StepNav; onSkipAll: () => void }) {
  const { t } = useTranslation();
  return (
    <StepFrame nav={nav} title={t("wizard.welcome.title")} primary={{ label: t("wizard.welcome.start"), onClick: nav.next }}
      secondary={{ label: t("wizard.welcome.skip"), onClick: onSkipAll, testId: "wizard-skip-all" }}>
      <p className="lead">{t("wizard.welcome.lead")}</p>
      <ul className="welcome-points">
        <li><SwipeDemo next="left" /><span>{t("wizard.welcome.p1")}</span></li>
        <li><HoldStillDemo /><span>{t("wizard.welcome.p2")}</span></li>
      </ul>
      <p className="privacy-line"><Icon name="shield" size={16} /> {t("wizard.welcome.privacy")}</p>
    </StepFrame>
  );
}

// ---------------------------------------------------------------------------------------------
/** First run: try both directions, then pick the one that felt natural (backlog question). */
export function DirectionStep({ nav }: { nav: StepNav }) {
  const { t } = useTranslation();
  const reverse = useSettings((s) => s.reverse);
  const update = useSettings((s) => s.update);
  const [tried, setTried] = useState<{ left: number; right: number }>({ left: 0, right: 0 });
  const [last, setLast] = useState<"left" | "right" | null>(null);
  useMovements((m) => {
    if (Math.abs(m.dy) > Math.abs(m.dx)) return;
    const dir = m.dx < 0 ? "left" : "right";
    setLast(dir);
    setTried((s) => ({ ...s, [dir]: s[dir] + 1 }));
  });
  const choice = reverse ? "right" : "left";
  return (
    <StepFrame nav={nav} title={t("wizard.direction.title")} onBack={nav.back} primary={{ label: t("common.next"), onClick: nav.next }}>
      <p>{t("wizard.direction.lead")}</p>
      <div className="direction-cards" role="radiogroup" aria-label={t("wizard.direction.title")}>
        {(["left", "right"] as const).map((d) => (
          <button key={d} role="radio" aria-checked={choice === d} className="direction-card" data-testid={`direction-${d}`}
            data-flash={last === d ? "true" : undefined} onClick={() => update({ reverse: d === "right" })}>
            <DirectionIllustration next={d} />
            <strong>{t(d === "left" ? "prefs.directionLeft" : "prefs.directionRight")}</strong>
            <small>{t(d === "left" ? "wizard.direction.leftHint" : "wizard.direction.rightHint")}</small>
            <span className="tried">{tried[d] > 0 ? t("wizard.direction.tried", { n: tried[d] }) : " "}</span>
          </button>
        ))}
      </div>
      <p className="dim small">{t("wizard.direction.note")}</p>
    </StepFrame>
  );
}

// ---------------------------------------------------------------------------------------------
const checkState = (c: Check): "ok" | "bad" | "wait" => (c === "ok" ? "ok" : c === "unknown" ? "wait" : "bad");

export function FramingStep({ nav }: { nav: StepNav }) {
  const { t } = useTranslation();
  const engine = useEngineInstance();
  const { video } = useFrame();
  const [luma, setLuma] = useState<number | null>(null);
  const [poses, setPoses] = useState<PoseObs[] | null>(null);
  const [handPx, setHandPx] = useState<number | null>(null);

  useEffect(() => engine.requestPose({ fullFrame: true }), [engine]);
  useEffect(() => {
    let last = 0;
    return engine.observations.subscribe((f) => {
      if (f.t - last < 0.3) return;
      last = f.t;
      if (f.poses) setPoses(f.poses);
    });
  }, [engine]);
  useEffect(() => engine.frames.subscribe((s) => setHandPx(s.hands[0] ? s.hands[0].hand.scale : null)), [engine]);
  useEffect(() => {
    if (!video) return;
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 24;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const id = window.setInterval(() => {
      if (!ctx || video.readyState < 2) return;
      ctx.drawImage(video, 0, 0, 32, 24);
      setLuma(meanLuma(ctx.getImageData(0, 0, 32, 24).data)); // in memory only, discarded at once
    }, 400);
    return () => window.clearInterval(id);
  }, [video]);

  const r = checkFraming(luma, poses, handPx, video?.videoWidth || 640);
  const allOk = r.light === "ok" && r.distance === "ok" && r.hand === "ok";
  // The hand is up in front of the camera, not on the mouse: continue by itself once all is well.
  useAutoNext(allOk, nav.next, FRAMING_HOLD_MS);
  return (
    <StepFrame nav={nav} title={t("wizard.framing.title")} onBack={nav.back}
      primary={{ label: allOk ? t("common.next") : t("wizard.continueAnyway"), onClick: nav.next }}>
      <SilhouetteGuide ok={allOk} />
      <p>{t("wizard.framing.lead")}</p>
      {allOk && <AutoNextNote />}
      <div className="checks" data-testid="framing-checks">
        <CheckRow state={checkState(r.light)} label={t("wizard.framing.light")} detail={r.light === "low" ? t("wizard.framing.lightLow") : r.light === "high" ? t("wizard.framing.lightHigh") : undefined} />
        <CheckRow state={checkState(r.distance)} label={t("wizard.framing.distance")} detail={r.distance === "low" ? t("wizard.framing.tooFar") : r.distance === "high" ? t("wizard.framing.tooClose") : r.distance === "unknown" ? t("wizard.framing.noPerson") : undefined} />
        <CheckRow state={checkState(r.hand)} label={t("wizard.framing.hand")} detail={r.hand === "low" ? t("wizard.framing.handSmall") : r.hand === "unknown" ? t("wizard.framing.showHand") : undefined} />
      </div>
    </StepFrame>
  );
}

// ---------------------------------------------------------------------------------------------
const OBSERVE_S = 3;

/** Proposes the presenter zone from the people in view, then lets the user adjust it (MHR01). */
export function ZoneStep({ nav }: { nav: StepNav }) {
  const { t } = useTranslation();
  const engine = useEngineInstance();
  const stored = useSettings((s) => s.zone);
  const update = useSettings((s) => s.update);
  const setDraft = useUi((s) => s.setZoneDraft);
  const [phase, setPhase] = useState<"observing" | "edit">("observing");
  const [zone, setZone] = useState<Rect | null>(stored);
  const [found, setFound] = useState(true);
  const [run, setRun] = useState(0);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (phase !== "observing") return;
    const release = engine.requestPose({ fullFrame: true });
    const seen: PoseObs[][] = [];
    let t0: number | null = null;
    const off = engine.observations.subscribe((f) => {
      t0 ??= f.t;
      if (f.poses) seen.push(f.poses);
      setProgress(Math.min(1, (f.t - t0) / OBSERVE_S));
      if (f.t - t0 >= OBSERVE_S) {
        off();
        const z = proposeZone(seen);
        setFound(z !== null);
        setZone(z ?? stored);
        setPhase("edit");
      }
    });
    return () => {
      off();
      release();
    };
  }, [engine, phase, run, stored]);

  useEffect(() => {
    setDraft(phase === "edit" ? zone : null);
  }, [phase, zone, setDraft]);
  useEffect(() => () => setDraft(undefined), [setDraft]);

  const confirm = () => {
    update({ zone });
    nav.next();
  };
  if (phase === "observing") {
    return (
      <StepFrame nav={nav} title={t("wizard.zone.title")} onBack={nav.back} secondary={{ label: t("common.skip"), onClick: nav.next }}>
        <p>{t("wizard.zone.observing")}</p>
        <div className="progress"><div style={{ width: `${progress * 100}%` }} /></div>
        <p className="dim small"><Icon name="info" size={14} /> {t("wizard.zone.fullFrameNote")}</p>
      </StepFrame>
    );
  }
  return (
    <StepFrame nav={nav} title={t("wizard.zone.title")} onBack={nav.back}
      primary={{ label: t("wizard.zone.confirm"), onClick: confirm, testId: "zone-confirm" }}
      secondary={{ label: t("wizard.zone.again"), onClick: () => { setPhase("observing"); setRun((r) => r + 1); } }}>
      {zone && <ZoneEditor zone={zone} onChange={setZone} />}
      <p>{found ? t("wizard.zone.lead") : t("wizard.zone.nobody")}</p>
      <ul className="small-list">
        <li>{t("wizard.zone.tipDrag")}</li>
        <li>{t("wizard.zone.tipPrivacy")}</li>
      </ul>
      <div className="button-row">
        {zone ? (
          <button className="link" data-testid="zone-whole" onClick={() => setZone(null)}>{t("wizard.zone.whole")}</button>
        ) : (
          <button className="link" onClick={() => setZone({ x: 0.15, y: 0.05, w: 0.7, h: 0.95 })}>{t("wizard.zone.limit")}</button>
        )}
      </div>
    </StepFrame>
  );
}

// ---------------------------------------------------------------------------------------------
/** After arming, the confirmation stays this long before the next step, so it can be read. */
export const ARM_CONFIRM_MS = 1800;

export function ArmStep({ nav, autoNext = true }: { nav: StepNav; autoNext?: boolean }) {
  const { t } = useTranslation();
  const engine = useEngineInstance();
  const [calibrated, setCalibrated] = useState(false);
  const [progress, setProgress] = useState(0);
  const [early, setEarly] = useState(false);
  // Start from scratch and wait for this hold, not an earlier calibration.
  useEffect(() => {
    engine.recalibrate();
    return engine.events.subscribe((e) => {
      if (e.kind === "calibrated") setCalibrated(true);
      // Swiped instead of holding still: say so, the step is about exactly this.
      if (e.kind === "ignored_uncalibrated") setEarly(true);
    });
  }, [engine]);
  // How far the hold is (steps of 10 %, so this does not render on every frame). Only from frames
  // that are not armed: the snapshot replayed on subscribing may be from before the reset above.
  useEffect(() => engine.frames.subscribe((s) => !s.calibrated && setProgress(Math.round(s.calibProgress * 10) / 10)), [engine]);
  useEffect(() => {
    if (!calibrated || !autoNext) return;
    const id = window.setTimeout(nav.next, ARM_CONFIRM_MS);
    return () => window.clearTimeout(id);
  }, [calibrated, autoNext, nav.next]);
  const pct = Math.round(progress * 100);
  return (
    <StepFrame nav={nav} title={t("wizard.arm.title")} onBack={nav.back}
      primary={{ label: calibrated ? t("common.next") : t("common.skip"), onClick: nav.next }}>
      <div className="arm-visual">
        <HoldStillDemo />
        <p>{t("wizard.arm.lead")}</p>
      </div>
      {/* Gestures off until the hold is done, then an unmistakable confirmation. */}
      <AnimatePresence mode="wait">
        {calibrated ? (
          <motion.div key="on" className="arm-state" data-state="on" role="status" data-testid="arm-done"
            initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}>
            <span className="arm-state-icon"><Icon name="check" size={22} /></span>
            <div><strong>{t("wizard.arm.done")}</strong><small>{t("wizard.arm.onDetail")}</small></div>
          </motion.div>
        ) : (
          <motion.div key="off" className="arm-state" data-state="off" role="status" data-testid="arm-off"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <span className="arm-state-icon"><Icon name="hand" size={18} /></span>
            <div>
              <strong>{t("wizard.arm.off")}</strong>
              <div className="progress" role="progressbar" aria-label={t("wizard.arm.title")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                <div style={{ width: `${pct}%` }} />
              </div>
              <small>{t("wizard.arm.progress", { p: pct })}</small>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {early && !calibrated && <p className="warn-note" data-testid="arm-early"><Icon name="info" size={16} /> {t("wizard.arm.early")}</p>}
    </StepFrame>
  );
}

// ---------------------------------------------------------------------------------------------
export const PRACTICE_PER_SIDE = 3;
/** Once a direction's swipes are complete, the step waits this long before moving on (ms): time to delete one. */
export const PRACTICE_CONFIRM_MS = 3000;

/** A recorded practice swipe; the id stays when others are deleted. */
export interface PracticeSwipe {
  id: number;
  move: Movement;
}

/** One presenter's practice swipes, per command, and their talking (null: not recorded). */
export type PracticeSet = Record<"next" | "prev", PracticeSwipe[]> & { talk: TalkRecording | null };

const swipesOf = (people: readonly PracticeSet[]) => people.map((p) => [...p.next, ...p.prev].map((s) => s.move));
/** The hands that may change slides. */
const sidesOf = (preferred: PreferredHand): Side[] => (preferred === "either" ? ["left", "right"] : [preferred]);

/**
 * The values from everyone's practice swipes alone (autotuneGroup) on top of the current ones, with
 * no speed or straightness limit: what the talking is checked against. The current values when the
 * practice swipes are not enough to tune anything.
 */
export function practiceBase(people: readonly PracticeSet[], current: SwipeParams): SwipeParams {
  const r = autotuneGroup(swipesOf(people));
  return { ...current, ...(r.used >= MIN_USABLE ? r.params : {}), minSpeed: 0, minStraightness: 0 };
}

/** Enough practice swipes to tune from: only then is there anything to compare the talking with. */
export const practiceReady = (people: readonly PracticeSet[]) => autotuneGroup(swipesOf(people)).used >= MIN_USABLE;

/** Presenters who can practise one after the other (as many as the app can tell apart). */
export const MAX_PRACTICE_PEOPLE = 4;

let nextSwipeId = 1;

/**
 * Practice for one command at a time ("next", then "prev"), so the hand coming back after a swipe
 * is never counted as a swipe the other way: only movements in this step's direction count. Every
 * recorded swipe can be deleted and done again; once all are there, a short countdown leaves time
 * for that before the step moves on by itself (the hands are busy, the mouse is out of reach).
 */
export function PracticeStep({ nav, command, person = 0, people = 1, swipes, onChange }: {
  nav: StepNav;
  command: "next" | "prev";
  /** Which presenter practises (0 = the first), out of `people`; shown only with several. */
  person?: number;
  people?: number;
  swipes: PracticeSwipe[];
  onChange: (swipes: PracticeSwipe[]) => void;
}) {
  const { t } = useTranslation();
  const reverse = useSettings((s) => s.reverse);
  const several = useSettings((s) => s.maxPeople > 1);
  const want = practiceDirection(command, reverse);
  const [feedback, setFeedback] = useState<{ id: number; kind: "ok" | "diagonal" } | null>(null);
  // useMovements calls the newest version of this callback, so `swipes` is always current.
  useMovements((m) => {
    // As generous as calibration may tune the angle; steeper movements are not swipes.
    const verdict = judgePracticeMove(m, want, AUTOTUNE_BOUNDS.maxSlope[1]);
    if (verdict === "other") return; // the hand coming back, or the other direction
    if (verdict === "diagonal") {
      setFeedback({ id: Date.now(), kind: "diagonal" });
      return;
    }
    if (swipes.length >= PRACTICE_PER_SIDE) return;
    onChange([...swipes, { id: nextSwipeId++, move: m }]);
    setFeedback({ id: Date.now(), kind: "ok" });
  });
  const done = swipes.length >= PRACTICE_PER_SIDE;
  useAutoNext(done, nav.next, PRACTICE_CONFIRM_MS);
  const dirText = t(want === "left" ? "wizard.practice.toLeft" : "wizard.practice.toRight");
  const cmdText = t(command === "next" ? "pill.nextSlide" : "pill.prevSlide");
  const title = t(command === "next" ? "wizard.practice.titleNext" : "wizard.practice.titlePrev");
  return (
    <StepFrame nav={nav} title={people > 1 ? t("wizard.practice.personTitle", { n: person + 1, title }) : title} onBack={nav.back}
      primary={{ label: done ? t("common.next") : t("common.skip"), onClick: nav.next }}>
      {person > 0 && command === "next" && (
        <p className="info-note" data-testid="practice-handover">
          <Icon name="info" size={16} /> {t(several ? "wizard.practice.handoverClaim" : "wizard.practice.handover", { n: person + 1 })}
        </p>
      )}
      <p>{t("wizard.practice.lead", { n: PRACTICE_PER_SIDE, dir: dirText, cmd: cmdText })}</p>
      <div className="practice-target" data-testid="practice" data-direction={want} data-done={done}>
        <Icon name={want === "left" ? "arrowLeft" : "arrowRight"} size={28} />
        <ol className="practice-slots" aria-label={t("wizard.practice.slots", { cmd: cmdText })}>
          {Array.from({ length: PRACTICE_PER_SIDE }, (_, i) => {
            const s = swipes[i];
            return (
              <li key={s ? s.id : `empty${i}`} className="pip practice-slot" data-on={!!s} data-testid="practice-slot">
                <span className="slot-n">{i + 1}</span>
                {s ? (
                  <>
                    <span className="slot-measure">{t("wizard.practice.measure", { d: Math.abs(s.move.dx).toFixed(1), s: s.move.duration.toFixed(2) })}</span>
                    <button className="icon-btn slot-delete" data-testid="practice-delete" aria-label={t("wizard.practice.delete", { n: i + 1 })}
                      title={t("wizard.practice.delete", { n: i + 1 })} onClick={() => onChange(swipes.filter((x) => x.id !== s.id))}>
                      <Icon name="close" size={14} />
                    </button>
                  </>
                ) : (
                  <span className="slot-measure dim">{t("wizard.practice.empty")}</span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <div className="practice-feedback" aria-live="polite">
        <AnimatePresence mode="wait">
          {feedback && (
            <motion.span key={feedback.id} className={`fb ${feedback.kind}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              {feedback.kind === "ok" ? t("wizard.practice.ok") : t("wizard.practice.diagonal")}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      {done ? (
        <CountdownNote total={PRACTICE_CONFIRM_MS} text={(sec) => t("wizard.practice.countdown", { n: PRACTICE_PER_SIDE, s: sec })} />
      ) : (
        <p className="dim small">{t("wizard.practice.note")}</p>
      )}
    </StepFrame>
  );
}

/** "All recorded, continuing in 3 s": counts down from when it appears (it remounts each time). */
function CountdownNote({ total, text }: { total: number; text: (seconds: number) => string }) {
  const [end] = useState(() => performance.now() + total);
  const [left, setLeft] = useState(total);
  useEffect(() => {
    const id = window.setInterval(() => setLeft(Math.max(0, end - performance.now())), 200);
    return () => window.clearInterval(id);
  }, [end]);
  return (
    <p className="ok-note" data-testid="auto-next" role="status">
      <Icon name="check" size={18} /> {text(Math.ceil(left / 1000))}
    </p>
  );
}

// ---------------------------------------------------------------------------------------------
/**
 * The presenter talks for TALK_SECONDS as when presenting (time counts only while a hand is in
 * view). The summary then sets the swipe limits between these movements and the practice swipes.
 * Meanwhile it shows how many movements would have changed a slide with the values from the
 * practice swipes alone. Only palm positions are kept, in memory, until the wizard closes (MHR08).
 * Without enough practice swipes there is nothing to compare with: the step says so and records nothing.
 */
export function TalkStep({ nav, person = 0, people = 1, ready = true, recording, base, onChange }: {
  nav: StepNav;
  person?: number;
  people?: number;
  /** Enough practice swipes (practiceReady). */
  ready?: boolean;
  /** This presenter's finished (or kept partial) recording, null before. */
  recording: TalkRecording | null;
  /** The values the live count uses (practiceBase). */
  base: SwipeParams;
  onChange: (recording: TalkRecording | null) => void;
}) {
  const { t } = useTranslation();
  const engine = useEngineInstance();
  const sides = sidesOf(useSettings((s) => s.preferredHand));
  const done = recording !== null && recording.seconds >= TALK_SECONDS;
  const recorder = useRef<TalkRecorder | null>(null);
  const [run, setRun] = useState(0);
  const [live, setLive] = useState({ seconds: 0, count: 0, inView: true });
  const shown = done ? { seconds: recording.seconds, count: talkTriggers(recording, base, sides).length, inView: true } : live;

  const tick = useEffectEvent((rec: TalkRecording, inView: boolean) => {
    setLive({ seconds: rec.seconds, count: talkTriggers(rec, base, sides).length, inView });
    if (rec.seconds >= TALK_SECONDS) onChange(rec);
  });
  useEffect(() => {
    if (done || !ready) return;
    const rec = new TalkRecorder();
    recorder.current = rec;
    let shownAt = -Infinity;
    const off = engine.frames.subscribe((s) => {
      const hands = speakerHands(s);
      const bySide: Partial<Record<Side, Hand>> = {};
      for (const h of hands) bySide[h.side] ??= h.hand;
      rec.update(s.t, bySide);
      if (s.t - shownAt < 0.25) return; // a few updates per second are enough to read
      shownAt = s.t;
      tick(rec.recording, hands.length > 0);
    });
    return () => {
      off();
      recorder.current = null;
    };
  }, [engine, done, ready, run]);

  useAutoNext(done, nav.next, PRACTICE_CONFIRM_MS);
  const again = () => {
    onChange(null);
    setLive({ seconds: 0, count: 0, inView: true });
    setRun((r) => r + 1);
  };
  // Leaving early keeps what was recorded, if it is enough to learn from.
  const leave = () => {
    const partial = recorder.current?.recording;
    if (!done && partial && partial.seconds >= TALK_MIN_SECONDS) onChange(partial);
    nav.next();
  };
  const secs = Math.min(TALK_SECONDS, Math.floor(shown.seconds));
  const title = t("wizard.talk.title");
  const heading = people > 1 ? t("wizard.practice.personTitle", { n: person + 1, title }) : title;
  if (!ready) {
    return (
      <StepFrame nav={nav} title={heading} onBack={nav.back} primary={{ label: t("common.skip"), onClick: nav.next }}>
        <p className="info-note" data-testid="talk-needs-practice"><Icon name="info" size={16} /> {t("wizard.talk.needsPractice")}</p>
      </StepFrame>
    );
  }
  return (
    <StepFrame nav={nav} title={heading} onBack={nav.back}
      primary={{ label: done ? t("common.next") : shown.seconds >= TALK_MIN_SECONDS ? t("wizard.talk.useShort", { s: secs }) : t("common.skip"), onClick: leave }}
      secondary={done ? { label: t("wizard.talk.again"), onClick: again, testId: "talk-again" } : undefined}>
      <p>{t("wizard.talk.lead", { s: TALK_SECONDS })}</p>
      <div className="talk-record" data-testid="talk" data-done={done}>
        <div className="progress" role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={TALK_SECONDS} aria-valuenow={secs}>
          <div style={{ width: `${(100 * secs) / TALK_SECONDS}%` }} />
        </div>
        <small data-testid="talk-progress">{t("wizard.talk.progress", { s: secs, total: TALK_SECONDS })}</small>
        <p className="talk-count" data-testid="talk-count" data-count={shown.count} aria-live="polite">{t("wizard.talk.count", { count: shown.count })}</p>
        <small className="dim">{t("wizard.talk.countNote")}</small>
      </div>
      {!shown.inView && !done && <p className="warn-note" data-testid="talk-no-hands"><Icon name="info" size={16} /> {t("wizard.talk.noHands")}</p>}
      {done ? (
        <CountdownNote total={PRACTICE_CONFIRM_MS} text={(sec) => t("wizard.talk.countdown", { s: sec })} />
      ) : (
        <p className="privacy-line small"><Icon name="shield" size={14} /> {t("wizard.talk.privacy")}</p>
      )}
    </StepFrame>
  );
}

// ---------------------------------------------------------------------------------------------
/**
 * The tuned values next to the current ones; the user decides whether they are used. Usually for
 * one presenter. "Another person" lets further presenters practise too: then the values are the
 * most generous of everyone's (autotuneGroup), and each presenter is listed and can be removed.
 */
export function SummaryStep({ nav, people, onAddPerson, onRemovePerson }: {
  nav: StepNav;
  people: PracticeSet[];
  /** Undefined once no further presenter can be added. */
  onAddPerson?: () => void;
  onRemovePerson: (i: number) => void;
}) {
  const { t } = useTranslation();
  const swipe = useSettings((s) => s.swipe);
  const preferred = useSettings((s) => s.preferredHand);
  const openHand = useSettings((s) => s.openHand);
  const updateSwipe = useSettings((s) => s.updateSwipe);
  const result = autotuneGroup(swipesOf(people));
  const usable = result.used >= MIN_USABLE;
  const group = people.length > 1;
  // Then against everyone's talking (a few ms per try: only when the practice or the talking changed).
  const talk = useMemo(
    () => (usable ? tuneAgainstTalk(practiceBase(people, swipe), swipesOf(people).flat(), people.flatMap((p) => (p.talk ? [p.talk] : [])), sidesOf(preferred)) : null),
    [usable, people, swipe, preferred],
  );
  const tuned: Pick<SwipeParams, TunedKey> = talk ? pickTuned(talk.params) : { ...result.params, minSpeed: 0, minStraightness: 0 };
  const practiceRows: { key: keyof TunedParams; fmt: (v: number) => string }[] = [
    { key: "distance", fmt: (v) => t("wizard.summary.handLengths", { v: v.toFixed(1) }) },
    { key: "window", fmt: (v) => `${(v * 1000).toFixed(0)} ms` },
    { key: "maxSlope", fmt: (v) => `${Math.round((Math.atan(v) * 180) / Math.PI)}°` },
  ];
  const rows: { key: TunedKey; fmt: (v: number) => string }[] = [
    ...practiceRows,
    { key: "minSpeed", fmt: (v) => (v > 0 ? t("wizard.summary.speed", { v: v.toFixed(1) }) : t("wizard.summary.off")) },
    { key: "minStraightness", fmt: (v) => (v > 0 ? `${Math.round(v * 100)} %` : t("wizard.summary.off")) },
  ];
  const keep: Action = { label: t("wizard.summary.keep"), onClick: nav.finish, testId: "summary-keep" };
  return (
    <StepFrame nav={nav} title={t(group ? "wizard.summary.titleGroup" : "wizard.summary.title")} onBack={nav.back}
      primary={usable ? { label: t("wizard.summary.use"), onClick: () => { updateSwipe(tuned); nav.finish(); }, testId: "summary-use" } : { ...keep, label: t("common.done") }}
      secondary={usable ? keep : undefined}>
      {usable ? (
        <>
          <p>{group ? t("wizard.summary.leadGroup", { count: result.counted }) : t("wizard.summary.lead", { n: result.used })}</p>
          <table className="summary-table" data-testid="summary-table">
            <thead><tr><th /><th>{t("wizard.summary.now")}</th><th>{t("wizard.summary.new")}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} data-testid={`summary-${r.key}`}>
                  <th>{t(`wizard.summary.${r.key}`)}</th>
                  <td>{r.fmt(swipe[r.key])}</td>
                  <td data-changed={swipe[r.key] !== tuned[r.key]} data-value={tuned[r.key]}>{r.fmt(tuned[r.key])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {talk && <TalkNote result={talk} openHand={openHand} />}
          {result.counted > 1 && atGenerousBound(result.params) && (
            <p className="warn-note" data-testid="summary-generous"><Icon name="info" size={16} /> {t("wizard.summary.generous")}</p>
          )}
        </>
      ) : (
        <p>{t("wizard.summary.notEnough")}</p>
      )}
      {group && (
        <ul className="summary-people" aria-label={t("wizard.summary.peopleLabel")} data-testid="summary-people">
          {people.map((p, i) => {
            const own = result.people[i]!;
            const counts = own.used >= MIN_USABLE;
            return (
              <li key={i} data-counts={counts} data-testid="summary-person">
                <span className="slot-n">{i + 1}</span>
                <span className="summary-person-text">
                  <strong>{t("wizard.summary.person", { n: i + 1 })}</strong>
                  <small>
                    {counts
                      ? practiceRows.map((r) => r.fmt(own.params[r.key])).join(" · ")
                      : t("wizard.summary.personTooFew", { count: p.next.length + p.prev.length })}
                  </small>
                </span>
                <button className="icon-btn slot-delete" data-testid="summary-remove-person" aria-label={t("wizard.summary.removePerson", { n: i + 1 })}
                  title={t("wizard.summary.removePerson", { n: i + 1 })} onClick={() => onRemovePerson(i)}>
                  <Icon name="close" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {onAddPerson && (
        <div className="button-row">
          <button className="link" data-testid="summary-add-person" onClick={onAddPerson}>
            {t("wizard.summary.addPerson")}
          </button>
        </div>
      )}
    </StepFrame>
  );
}

type TunedKey = keyof TunedParams | "minSpeed" | "minStraightness";
const pickTuned = (p: SwipeParams): Pick<SwipeParams, TunedKey> => ({
  distance: p.distance, window: p.window, maxSlope: p.maxSlope, minSpeed: p.minSpeed, minStraightness: p.minStraightness,
});

/** What the talking step found (see TalkVerdict). */
function TalkNote({ result, openHand }: { result: TalkTuneResult; openHand: boolean }) {
  const { t } = useTranslation();
  const attrs = { "data-testid": "summary-talk", "data-verdict": result.verdict, "data-before": result.before, "data-after": result.after };
  switch (result.verdict) {
    case "none":
      return <p className="summary-talk dim small" {...attrs}>{t("wizard.summary.talkNone")}</p>;
    case "clean":
      return <p className="summary-talk ok-note" {...attrs}><Icon name="check" size={18} /> {t("wizard.summary.talkClean")}</p>;
    case "separated":
      return <p className="summary-talk ok-note" {...attrs}><Icon name="check" size={18} /> {t("wizard.summary.talkSeparated", { count: result.before })}</p>;
    case "overlap":
      return (
        <p className="summary-talk warn-note" {...attrs}>
          <Icon name="info" size={16} />
          <span>{t("wizard.summary.talkOverlap", { after: result.after, before: result.before })}{!openHand && <> {t("wizard.summary.talkOpenHand")}</>}</span>
        </p>
      );
  }
}

// ---------------------------------------------------------------------------------------------
export function DoneStep({ nav, onPresent }: { nav: StepNav; onPresent: () => void }) {
  const { t } = useTranslation();
  const reverse = useSettings((s) => s.reverse);
  return (
    <StepFrame nav={nav} title={t("wizard.done.title")} onBack={nav.back}
      primary={{ label: t("main.present"), onClick: onPresent, testId: "done-present" }}
      secondary={{ label: t("wizard.done.stay"), onClick: nav.finish, testId: "done-stay" }}>
      <SwipeDemo next={reverse ? "right" : "left"} />
      <p>{t("wizard.done.lead")}</p>
      <p className="dim small">{t("wizard.done.calibrateLater")}</p>
    </StepFrame>
  );
}
