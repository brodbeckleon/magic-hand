import { useEffect, useRef, useState } from "react";
import { classifyFocus, type FrontApp } from "../../core/focus/classify.ts";
import { useTranslation } from "react-i18next";
import { platform } from "../../platform/index.ts";
import { RecBadge } from "../debug/DevPanel.tsx";
import { Icon } from "../design/Icon.tsx";
import { useEngineInstance } from "../engine/context.ts";
import { useEngine } from "../state/engine.ts";
import { eventText } from "../state/eventText.ts";
import { useSettings } from "../state/settings.ts";
import { useUi } from "../state/ui.ts";
import { liveStatus, PILL_LABEL, pillState } from "./pillStatus.ts";

/**
 * The window while presenting: an always-on-top bar with the state and the last action, and the
 * live camera (the <video> and overlays of the main view, repositioned by CSS): none, a small
 * thumbnail, or a large view with the hand skeleton so you see that your hand is tracked.
 */
export function Pill() {
  const { t } = useTranslation();
  const engine = useEngineInstance();
  const paused = useEngine((s) => s.paused);
  const calibrated = useEngine((s) => s.calibrated);
  const setView = useUi((s) => s.setView);
  const setPillHidden = useUi((s) => s.setPillHidden);
  const hidden = useUi((s) => s.pillHidden);
  const camera = useSettings((s) => s.pill.camera);
  const keyMapping = useSettings((s) => s.keyMapping);
  const last = useRef<HTMLSpanElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const badge = useRef<HTMLSpanElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  const [focus, setFocus] = useState<FrontApp | null>(null);

  // Warn when the slide keys would go to another app (a chat window popped up, wrong window clicked).
  // Not while paused (no keys are sent) or hidden (nobody would see the warning).
  useEffect(() => {
    if (paused || hidden) return;
    let alive = true;
    const poll = () => void platform.frontmostApp().then((a) => alive && setFocus(a), () => undefined);
    poll();
    const id = window.setInterval(poll, 2000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [paused, hidden]);
  // A stale answer from before the pause must not show a warning.
  const focusKind = classifyFocus(paused || hidden ? null : focus);

  // Second line: what Magic Hand sees right now, briefly replaced by what just happened. Direct DOM
  // writes, and only when something changed (this runs on every analysed frame).
  useEffect(() => {
    let timer = 0;
    let back = 0;
    let eventUntil = 0;
    let statusKey = "";
    let statusText = "";
    const show = (text: string) => {
      if (last.current && last.current.textContent !== text) last.current.textContent = text;
    };
    const offEvents = engine.events.subscribe((e) => {
      if (!pill.current) return;
      // The arrow shows which way the hand moved; a slide button has none.
      const arrow = (e.kind === "next" || e.kind === "prev") && e.swipe ? `${e.swipe === "left" ? "←" : "→"} ` : "";
      show(arrow + eventText(t, "pill.event", e));
      eventUntil = performance.now() + EVENT_SHOW_MS;
      pill.current.dataset.flash = e.kind;
      clearTimeout(timer);
      clearTimeout(back);
      timer = window.setTimeout(() => {
        if (pill.current) delete pill.current.dataset.flash;
      }, 900);
      // Back to the live status even if no frame comes (paused: what still works).
      back = window.setTimeout(() => show(useEngine.getState().paused ? t("pill.pausedHint") : statusText), EVENT_SHOW_MS);
    });
    const offFrames = engine.frames.subscribe((s) => {
      const seen = String(s.hands.length > 0);
      if (badge.current && badge.current.dataset.seen !== seen) badge.current.dataset.seen = seen;
      const status = liveStatus(s);
      updateRing(ring.current, status.claim);
      if (status.key !== statusKey) {
        statusKey = status.key;
        statusText = t(status.text, status.args);
      }
      if (performance.now() >= eventUntil) show(statusText);
    });
    return () => {
      offEvents();
      offFrames();
      clearTimeout(timer);
      clearTimeout(back);
    };
  }, [engine, t]);

  // Paused: the camera is off, so the last status would be stale; say what still works instead.
  useEffect(() => {
    if (paused && last.current) last.current.textContent = t("pill.pausedHint");
    if (paused && badge.current) badge.current.dataset.seen = "false";
    updateRing(ring.current, 0);
  }, [paused, t]);

  useYieldFocusAfterDrag();

  // Clicking the pill activates our window on macOS; give the focus back to the presentation.
  const act = (fn: () => void) => () => {
    fn();
    void platform.yieldFocus();
  };

  // Camera off first (LED off, MHR08), then the app ends.
  const quit = () => {
    engine.dispose();
    void platform.quitApp();
  };

  const state = pillState({ paused, calibrated, focus: focusKind });
  return (
    <>
    {camera === "large" && <div className="pill-camera-drag" data-tauri-drag-region data-testid="pill-camera" />}
    <div ref={pill} className="pill glass" data-testid="pill" data-state={state} data-focus={focusKind} data-tauri-drag-region>
      {/* The state at a glance: a coloured symbol with an icon, and the label next to it (never
          colour alone). The icon for "hand seen" is switched per frame (data-seen), without React. */}
      <span ref={badge} className="pill-badge" data-state={state} data-seen="false" data-testid="pill-badge" aria-hidden data-tauri-drag-region>
        {/* Fills while someone holds up an open palm to take over (several people in view). */}
        <svg className="pill-ring" viewBox="0 0 24 24" aria-hidden data-testid="pill-takeover" data-progress="0" visibility="hidden">
          <circle ref={ring} cx="12" cy="12" r="10" fill="none" pathLength={100} strokeDasharray="100" strokeDashoffset="100" transform="rotate(-90 12 12)" />
        </svg>
        {state === "warning" && <Icon name="warning" size={16} className="badge-icon" />}
        {state === "paused" && <Icon name="pause" size={16} className="badge-icon" />}
        {state === "calibrating" && <Icon name="hand" size={15} className="badge-icon" />}
        {state === "active" && (
          <>
            <Icon name="check" size={16} className="badge-icon when-no-hand" />
            <Icon name="hand" size={15} className="badge-icon when-hand" />
          </>
        )}
      </span>
      {state === "warning" ? (
        // The keys would go to another app: neither swipes nor the slide buttons reach the slides.
        <div className="pill-text pill-warning" role="alert" data-testid="pill-focus-warning" data-tauri-drag-region>
          <strong data-tauri-drag-region>{t("pill.focusOther", { app: focus!.name })}</strong>
          <span className="pill-todo" data-tauri-drag-region>{t("pill.focusOtherHint")}</span>
        </div>
      ) : (
        <div className="pill-text" data-tauri-drag-region>
          <strong className="pill-label" data-testid="pill-state" aria-live="polite" data-tauri-drag-region>{t(PILL_LABEL[state])}</strong>
          <span ref={last} className="pill-last" data-testid="pill-status" aria-live="polite" data-tauri-drag-region />
        </div>
      )}
      <RecBadge />
      {!platform.native && <span className="pill-preview" title={t("main.browserPreview")}>{t("main.preview")}</span>}
      {/* Presenting without gestures: the same keys as a swipe, also paused or before arming. */}
      <div className="pill-slides" role="group" aria-label={t("pill.slides")}>
        {(["prev", "next"] as const).map((c) => (
          <button key={c} className="icon-btn slide-btn" data-testid={`pill-${c}`}
            aria-label={t(c === "prev" ? "pill.prevSlide" : "pill.nextSlide")}
            title={t(c === "prev" ? "pill.prevSlideHint" : "pill.nextSlideHint", { key: t(`keys.${keyMapping}.${c}`) })}
            onClick={() => void engine.slideKey(c, "bar")}>
            <Icon name={c === "prev" ? "arrowLeft" : "arrowRight"} />
          </button>
        ))}
      </div>
      {camera === "small" && <div className="pill-thumb-slot" data-tauri-drag-region />}
      <div className="pill-actions">
        <button
          className="icon-btn"
          data-testid="pill-pause"
          aria-label={paused ? t("pill.resume") : t("pill.pause")}
          title={paused ? t("pill.resume") : t("pill.pause")}
          onClick={act(() => engine.togglePause())}
        >
          <Icon name={paused ? "play" : "pause"} />
        </button>
        {/* The window keeps running invisibly (gestures work); the focus goes back via the effect. */}
        <button className="icon-btn" data-testid="pill-hide" aria-label={t("pill.hide")} title={t("pill.hideHint")} onClick={() => setPillHidden(true)}>
          <Icon name="hide" />
        </button>
        <button className="icon-btn" data-testid="pill-expand" aria-label={t("pill.expand")} title={t("pill.expand")} onClick={() => setView("main")}>
          <Icon name="expand" />
        </button>
        <button className="icon-btn" data-testid="pill-quit" aria-label={t("pill.quit")} title={t("pill.quit")} onClick={quit}>
          <Icon name="quit" />
        </button>
      </div>
    </div>
    </>
  );
}

/**
 * Dragging the pill (or clicking anywhere on it) activates our window on macOS, so once the mouse is
 * released the focus goes back to the presentation. Windows never activates the pill
 * (WS_EX_NOACTIVATE). Not gated on document.hasFocus(), which can stay true after the presentation
 * took the focus: yield_focus itself does nothing unless Magic Hand is really in front.
 */
function useYieldFocusAfterDrag() {
  useEffect(() => {
    if (!platform.native) return;
    let pressed = false;
    let timer = 0;
    const check = () => {
      window.clearTimeout(timer);
      // A native window drag swallows the pointerup: keep checking until the button is up.
      if (pressed) timer = window.setTimeout(check, 300);
      else void platform.yieldFocus();
    };
    const onFocus = () => (timer = window.setTimeout(check, 300));
    const onDown = () => (pressed = true);
    const onUp = () => {
      pressed = false;
      timer = window.setTimeout(check, 150);
    };
    const onMove = (e: PointerEvent) => e.buttons === 0 && (pressed = false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointermove", onMove, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointermove", onMove, true);
    };
  }, []);
}

/** How long an event replaces the live status in the bar. */
const EVENT_SHOW_MS = 1500;

function updateRing(circle: SVGCircleElement | null, claim: number): void {
  const svg = circle?.ownerSVGElement;
  if (!circle || !svg) return;
  const visible = claim > 0.05 ? "visible" : "hidden";
  if (svg.getAttribute("visibility") !== visible) svg.setAttribute("visibility", visible);
  const p = String(Math.round(claim * 100));
  if (svg.dataset.progress !== p) {
    svg.dataset.progress = p;
    circle.setAttribute("stroke-dashoffset", String(100 - Number(p)));
  }
}

export type PillCamera = "off" | "small" | "large";

const BAR_H = 64;
const LARGE_W = 450;
const GAP = 8;

/**
 * Window size in logical pixels while presenting; the large camera keeps the camera's aspect ratio.
 * The slide buttons (2 × 34 px and a 10 px gap) and the larger state symbol (+10 px) made the bar
 * 90 px wider, so the status text keeps about as much room as before them (and before the Hide and
 * Quit buttons). The large camera grew by 70 px only: its bar was the roomiest.
 */
export function pillSize(camera: PillCamera, aspect = 4 / 3): { width: number; height: number } {
  if (camera === "off") return { width: 454, height: BAR_H };
  if (camera === "small") return { width: 538, height: BAR_H };
  return { width: LARGE_W, height: Math.round((LARGE_W - 2 * GAP) / aspect) + 2 * GAP + BAR_H };
}
