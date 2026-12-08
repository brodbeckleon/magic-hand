import { localIsoTimestamp, toCsv, type LogEntry } from "../../core/log/csv.ts";
import { GesturePipeline, limitPeople, type PipelineEvent, type PipelineSnapshot } from "../../core/pipeline/GesturePipeline.ts";
import { nextTwoHandsAt, oneHandEnough, wantsSecondHand } from "../../core/pipeline/handCount.ts";
import type { FrameObs } from "../../core/types.ts";
import { platform } from "../../platform/index.ts";
import { classifyCameraError, closeCamera, isCameraError, openCamera } from "../../vision/camera.ts";
import { MainThreadVision, type VisionBackend } from "../../vision/backend.ts";
import { chosenDelegate, HANDEDNESS_SWAP, isNoGpuError, type Delegate } from "../../vision/landmarkers.ts";
import { LoadMeter, schedule } from "../../core/pipeline/scheduler.ts";
import { govern, INTERVAL_S, type GovernorState } from "../../core/pipeline/governor.ts";
import type { Rect } from "../../core/zone/Zone.ts";
import { ReplaySource } from "../../vision/sources/ReplaySource.ts";
import type { FrameMeta, LandmarkSource } from "../../vision/sources/types.ts";
import { WorkerSource, type WorkerStats } from "../../vision/sources/WorkerSource.ts";
import { FramePresenter } from "../../vision/sources/FramePresenter.ts";
import { VisionWorker } from "../../vision/worker/VisionWorker.ts";
import { parseResolution } from "../state/schema.ts";
import { encodeFrame, parseRecording, SCHEMA, type RecHeader } from "../../core/recording/format.ts";
import { diffEvents, toReplayEvent, type ReplayEvent } from "../../core/recording/replay.ts";
import { Recorder, readRecordingFile } from "../debug/Recorder.ts";
import { useDev } from "../state/dev.ts";
import { useEngine, type UiEvent, type UiEventKind } from "../state/engine.ts";
import { useSettings, type Settings } from "../state/settings.ts";
import { useUi } from "../state/ui.ts";
import { playCue } from "../sound.ts";
import { overlayVisibleNow } from "../overlay/svg.ts";
import { FrameBus } from "./FrameBus.ts";
import { sendSlideKey, type SlideKeyDeps } from "./slideKeys.ts";
import type { Command } from "../../core/types.ts";

const clock = () => new Date().toLocaleTimeString("de-CH", { hour12: false });

/**
 * Owns the camera, the landmark source and the gesture pipeline; turns triggers into keystrokes
 * and keeps the event log (in memory only, exported on request).
 *
 * The camera runs only while gesture control is on: pausing closes it (MHR08).
 */
export class Engine {
  readonly pipeline = new GesturePipeline();
  readonly frames = new FrameBus<PipelineSnapshot>();
  /** Fires for every event that should be visualised (arrow flash, toasts). */
  readonly events = new FrameBus<UiEvent>({ replay: false });
  /** Raw observations of every frame (wizards read poses from here). */
  readonly observations = new FrameBus<FrameObs>({ replay: false });
  readonly log: LogEntry[] = [];
  /** Vision timings (developer metrics). */
  workerStats: WorkerStats | null = null;
  /**
   * e2e builds only (benchmark, tests): replaces the detections of live camera frames while the
   * models still run, e.g. a person or a swiping hand in front of the fake camera.
   */
  sceneOverride: ((frame: FrameObs) => FrameObs) | null = null;

  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private vision: { backend: VisionBackend; ready: Promise<Delegate> } | null = null;
  private workerFailed = false;
  private poseRequests = 0;
  private keySuppressions = 0;
  private awake = 0;
  private recorder: Recorder | null = null;
  private recordTimer = 0;
  private frameIndex = 0;
  private lastT = 0;
  private lastSize = { w: 640, h: 480 };
  private fullFrameRequests = 0;
  private source: LandmarkSource | null = null;
  private nextEventId = 1;
  private fps = 0;
  private lastFrameAt = 0;
  private lastStatsAt = 0;
  private unsubscribeSettings: (() => void) | null = null;
  private generation = 0;
  private cameraKey = "";

  /** Opens the camera into `video` and starts detection. Safe to call again after stop(). */
  async start(video: HTMLVideoElement): Promise<void> {
    this.video = video;
    const gen = ++this.generation;
    // A previous camera (e.g. kept open during a replay, or opened before a model error) must be
    // closed, or its LED stays on after the next pause (MHR08).
    this.stopCamera();
    this.followSettings();
    const settings = useSettings.getState();
    this.cameraKey = cameraKeyOf(settings);
    useEngine.getState().set({ status: { kind: "starting" }, paused: false });
    try {
      // Load the model while the camera starts; the preview shows as soon as the camera is ready.
      const vision = this.loadVision(chosenDelegate());
      const stream = await openPreferredCamera(settings);
      if (gen !== this.generation) return closeCamera(stream);
      this.stream = stream;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      if (gen !== this.generation) return;
      useEngine.getState().set({ status: { kind: "loading" } });
      const source = await vision(video);
      if (gen !== this.generation) return;
      this.source = source;
      this.useSource(source);
      useEngine.getState().set({ status: { kind: "live" } });
    } catch (err) {
      if (gen !== this.generation) return;
      // Nothing is analysed on the error screen, so the camera must not stay on (MHR08).
      this.stopCamera();
      const isCamera = isCameraError(err);
      if (!isCamera) this.dropVision(); // let a retry load the model again
      const error = isCamera ? classifyCameraError(err) : isNoGpuError(err) ? "gpu" : "model";
      useEngine.getState().set({ status: { kind: "error", error } });
      console.error(err);
    }
  }

  /**
   * Prefers the vision worker (inference off the UI thread, zone crop); falls back to the main
   * thread (still on the GPU) if workers or the model cannot start there.
   */
  private loadVision(pref: Delegate): (video: HTMLVideoElement) => Promise<LandmarkSource> {
    if (!this.vision) {
      const backend: VisionBackend = !this.workerFailed && typeof Worker !== "undefined" ? new VisionWorker() : new MainThreadVision();
      this.vision = { backend, ready: backend.init(pref, 2) };
    }
    const v = this.vision;
    v.ready.catch(() => undefined);
    return async (video) => {
      try {
        const delegate = await v.ready;
        useEngine.getState().set({ delegate, worker: v.backend.inWorker });
      } catch (err) {
        if (!v.backend.inWorker) throw err;
        // E.g. WebKit before Safari 17 cannot use WebGL in workers: same analysis on the main thread.
        // Missing GPU errors land here too: the main thread may still have WebGL (it checks again).
        console.warn("vision worker unavailable, using the main thread", err);
        this.workerFailed = true;
        if (this.vision === v) this.dropVision();
        else v.backend.terminate();
        return this.loadVision(pref)(video);
      }
      const src = new WorkerSource(video, v.backend, () => this.needs(), { minInterval: () => this.minInterval(), display: () => this.display() });
      this.workerStats = src.stats;
      return src;
    };
  }


  private lastPresence = performance.now() / 1000;
  private presenceReset = true;

  /** Nobody in view for the configured time: turn the camera off (privacy, battery). */
  private checkIdle(t: number, present: boolean): void {
    if (present || this.presenceReset || this.awake > 0 || this.lastPresence > t) this.lastPresence = t;
    this.presenceReset = false;
    const minutes = useSettings.getState().autoPauseMinutes;
    if (minutes > 0 && !useEngine.getState().paused && t - this.lastPresence > minutes * 60) {
      this.setPaused(true, "idle");
    }
  }

  /** Speaker changes; a slide change sounds once its key was actually sent (see handle). */
  private cue(events: PipelineEvent[]): void {
    for (const e of events) if (e.type === "speaker" && e.person !== null) playCue("speaker");
  }

  private anyFar = false;
  private wristCrops: Rect[] = [];
  private numHands = 2;
  /** numPoses last sent to the vision backend (null: a new backend, not sent yet). */
  private posesApplied: number | null = null;
  private fewPeopleSince = 0;
  /** When a second hand was last wanted (see handCount.ts); one hand is enough some time after. */
  private twoHandsAt = -Infinity;
  /** Ask the vision backend for the one-hand model. */
  private oneHand = false;

  /**
   * One person in view and no second hand raised: the hand model looks for one hand, so it stops
   * searching the whole picture on every frame (about half its time). Decided on every analysed
   * frame; the pose (every 0.4 s) tells whether a second hand came up.
   */
  private updateHandCount(input: FrameObs): void {
    const frame = limitPeople(input, useSettings.getState().maxPeople);
    let second: boolean | null = null;
    if (frame.poses && this.personCount === 1) {
      // Several poses (one of them a phantom not yet confirmed): no reason to save then.
      const wrists = frame.hands.map((h) => h.landmarks[0]!);
      second = frame.poses.length === 1 ? wantsSecondHand(frame.poses[0]!, wrists, frame.width / frame.height) : frame.poses.length > 1 ? true : null;
    }
    this.twoHandsAt = nextTwoHandsAt(this.twoHandsAt, { t: frame.t, persons: this.personCount, hands: frame.hands.length, second });
    this.oneHand = useSettings.getState().dev.oneHand && oneHandEnough(this.twoHandsAt, frame.t);
  }

  /**
   * MediaPipe re-runs palm detection on every frame while fewer hands are tracked than numHands, so
   * we ask for 4 only while several people are in view (back to 2 after 3 s with one person).
   */
  private adaptNumHands(t: number): void {
    const worker = this.vision?.backend;
    if (!worker) return;
    const maxPeople = useSettings.getState().maxPeople;
    if (this.posesApplied !== maxPeople) worker.setNumPoses((this.posesApplied = maxPeople));
    if (maxPeople === 1) {
      // One presenter: never search for a second person's hands.
      if (this.numHands !== 2) worker.setNumHands((this.numHands = 2));
    } else if (this.personCount >= 2) {
      this.fewPeopleSince = t;
      if (this.numHands !== 4) worker.setNumHands((this.numHands = 4));
    } else if (this.numHands !== 2 && t - this.fewPeopleSince > 3) {
      worker.setNumHands((this.numHands = 2));
    }
  }

  private lastFaceAt = -Infinity;
  private lastPoseAt = -Infinity;
  private readonly load = new LoadMeter();
  private personCount = 0;

  /** What the next camera frame should be analysed for (zone crop, which models). */
  private needs() {
    const s = useSettings.getState();
    const st = this.workerStats;
    const loadMs = st ? this.load.observe(st.results, st.lastModelMs) : 0;
    const now = performance.now() / 1000;
    const plan = schedule({
      persons: this.personCount,
      wantFace: s.speaker.mode === "auto" && s.speaker.autoSignal !== "movement",
      loadMs,
      forcePose: this.poseRequests > 0,
      far: this.anyFar,
      sinceFace: now - this.lastFaceAt,
      sincePose: now - this.lastPoseAt,
      watching: this.governor?.mode !== "active",
    });
    if (plan.face) this.lastFaceAt = now;
    if (plan.pose) this.lastPoseAt = now;
    // Several people (numHands 4) keep the usual model.
    const oneHand = this.oneHand && this.numHands === 2;
    return { zone: s.zone, fullFrame: this.fullFrameRequests > 0, wristCrops: this.wristCrops, oneHand, ...plan };
  }

  /** Closes the vision backend; the next start creates a fresh one (with 2 hands, see adaptNumHands). */
  private dropVision(): void {
    this.vision?.backend.terminate();
    this.vision = null;
    this.numHands = 2;
    this.posesApplied = null;
  }

  /**
   * Asks for pose landmarks on every frame until the returned function is called. `fullFrame`
   * analyses the whole picture instead of the presenter zone (only for proposing a new zone).
   */
  requestPose(opts: { fullFrame?: boolean } = {}): () => void {
    this.poseRequests++;
    if (opts.fullFrame) this.fullFrameRequests++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.poseRequests--;
      if (opts.fullFrame) this.fullFrameRequests--;
    };
  }

  /** No keystrokes until the returned function is called (wizards: practice swipes). */
  suppressKeys(): () => void {
    this.keySuppressions++;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.keySuppressions--;
      }
    };
  }

  /**
   * While held (e.g. by an open wizard) the camera runs: a paused camera resumes, since the wizard
   * waits for frames and has no Resume button, and nobody in view does not turn it off.
   */
  keepAwake(): () => void {
    this.awake++;
    if (useEngine.getState().paused) this.setPaused(false);
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.awake--;
        this.presenceReset = true;
      }
    };
  }

  private presenter: FramePresenter | null = null;

  /** The canvas over the video where analysed frames are shown with their overlays (null: gone). */
  setDisplay(canvas: HTMLCanvasElement | null): void {
    this.presenter?.clear();
    // While the canvas shows a picture, the live video under it is shrunk (CSS): composing two
    // full-size camera pictures on every frame cost as much as the copies themselves.
    this.presenter = canvas ? new FramePresenter(canvas, { onShowing: (on) => (canvas.dataset.showing = String(on)) }) : null;
  }

  /**
   * Picture in step with the overlays while a hand is tracked (every frame analysed, the skeleton
   * drawn), the overlays can be seen and the setting is on. Otherwise the canvas is cleared and the
   * live video shows, with no copies made: nobody or no hand in view (fewer frames analysed, a
   * picture at that rate would stutter), the small bar thumbnail, the hidden bar.
   */
  private display(): FramePresenter | null {
    const p = this.presenter;
    if (!p) return null;
    if (useSettings.getState().dev.syncedVideo && this.governor?.mode === "active" && overlayVisibleNow()) return p;
    p.clear();
    return null;
  }

  /** Feeds frames from any source (live camera, recording replay, tests). */
  useSource(source: LandmarkSource, followSettings = true): void {
    if (followSettings) this.followSettings();
    // Camera frame rate only for the live camera (a replay has none).
    this.cameraStats = source instanceof WorkerSource ? source.stats : null;
    this.camWindow = null;
    this.camFps = null;
    this.presenceReset = true; // a new source may run on a different clock (recordings)
    this.governor = null; // likewise: the rate starts over
    this.twoHandsAt = -Infinity;
    this.oneHand = false;
    source.start((frame, meta) => this.onFrame(frame, meta));
  }

  /** Swaps the frame source (e.g. replaying a recording), keeping the camera open. */
  replaceSource(source: LandmarkSource, followSettings = true): void {
    this.source?.stop();
    this.presenter?.clear(); // a recording has no picture: the live video shows
    this.source = source;
    this.useSource(source, followSettings);
  }

  stop(): void {
    this.generation++;
    this.stopCamera();
    this.unsubscribeSettings?.();
    this.unsubscribeSettings = null;
    useEngine.getState().set({ status: { kind: "idle" } });
  }

  dispose(): void {
    this.stop();
    this.dropVision();
  }

  /** Pause = camera off (LED off), nothing is analysed. Resume reopens it; calibration is kept. */
  setPaused(paused: boolean, reason: "user" | "idle" = "user"): void {
    if (paused === useEngine.getState().paused) return;
    if (paused) {
      this.generation++;
      this.stopCamera();
      // Paused while the camera or model was still starting: that start was abandoned, so it must
      // not keep showing "Starting camera…" under the paused card.
      const { status } = useEngine.getState();
      const abandoned = status.kind === "starting" || status.kind === "loading";
      useEngine.getState().set({ paused: true, pausedReason: reason, ...(abandoned ? { status: { kind: "idle" } as const } : {}) });
    } else if (this.video) {
      void this.start(this.video);
    }
    this.addLog({ ereignis: paused ? "pause" : "fortgesetzt" });
  }

  togglePause(): void {
    this.setPaused(!useEngine.getState().paused);
  }

  recalibrate(): void {
    this.pipeline.resetCalibration();
    useEngine.getState().set({ calibrated: false });
    this.addLog({ ereignis: "kalibrierung_zurueckgesetzt" });
  }

  /** The presenter swiped but nothing happened (prototype key m). */
  markMissed(): void {
    this.recorder?.write({ type: "mark", t: this.lastT, kind: "missed" });
    this.emit("missed");
    this.addLog({ ereignis: "verpasst" });
  }

  /** A slide changed although nobody meant to (prototype key f). */
  markFalse(): void {
    this.recorder?.write({ type: "mark", t: this.lastT, kind: "false" });
    this.emit("false");
    this.addLog({ ereignis: "fehlausloesung" });
  }

  async exportCsv(extended = false): Promise<string | null> {
    const stamp = localIsoTimestamp(new Date()).replace(/[-:]/g, "").replace("T", "_").slice(0, 15);
    return platform.saveTextFile(`magic_hand_log_${stamp}.csv`, "csv", toCsv(this.log, extended));
  }

  // ---- Developer recordings (landmarks only, opt-in, MHR08) ----------------------------------

  static readonly MAX_RECORDING_MS = 30 * 60 * 1000;

  get recording(): boolean {
    return this.recorder !== null;
  }

  startRecording(): void {
    if (this.recorder) return;
    const s = useSettings.getState();
    const header: RecHeader = {
      type: "header", schema: SCHEMA, app: `magic-hand ${__APP_VERSION__}`, created: localIsoTimestamp(new Date()),
      platform: navigator.userAgent, src: this.lastSize, mirror: true, handednessSwap: HANDEDNESS_SWAP,
      zone: s.zone, settings: { swipe: s.swipe, reverse: s.reverse, preferredHand: s.preferredHand, speaker: s.speaker, farAssist: s.farAssist, openHand: s.openHand, smoothing: s.dev.smoothing, maxPeople: s.maxPeople },
    };
    this.recorder = new Recorder();
    this.recorder.write(header);
    this.frameIndex = 0;
    useDev.getState().set({ recording: { startedAt: Date.now(), seconds: 0, frames: 0 } });
    this.recordTimer = window.setInterval(() => {
      const r = this.recorder;
      const st = useDev.getState().recording;
      if (!r || !st) return;
      useDev.getState().set({ recording: { ...st, frames: r.frames, seconds: Math.round((Date.now() - st.startedAt) / 1000) } });
      if (Date.now() - st.startedAt > Engine.MAX_RECORDING_MS) void this.stopRecording(true);
    }, 500);
  }

  /** Ends the recording; `save` asks where to store it, otherwise it is discarded. */
  async stopRecording(save: boolean): Promise<string | null> {
    const r = this.recorder;
    if (!r) return null;
    this.recorder = null;
    window.clearInterval(this.recordTimer);
    useDev.getState().set({ recording: null });
    const bytes = await r.finish();
    if (!save) return null;
    const stamp = localIsoTimestamp(new Date()).replace(/[-:]/g, "").replace("T", "_").slice(0, 15);
    return platform.saveBinaryFile(`magic_hand_${stamp}.jsonl.gz`, bytes);
  }

  /**
   * Plays a recording through the live engine with its recorded settings (no keys sent) and
   * compares the outcome with the events recorded live.
   */
  async replayFile(file: File, speed = 1): Promise<void> {
    const rec = parseRecording(await readRecordingFile(file));
    const release = this.suppressKeys();
    this.unsubscribeSettings?.();
    this.unsubscribeSettings = null;
    this.pipeline.updateSettings(rec.header.settings);
    this.pipeline.resetCalibration();
    const live: ReplayEvent[] = [];
    const total = rec.frames.length;
    let done = 0;
    const progress = (finished: boolean, diff: number | null) =>
      useDev.getState().set({ replay: { name: file.name, done, total, finished, diff } });
    progress(false, null);
    this.eventTap = (e) => live.push(toReplayEvent(e));
    this.frameTap = () => ++done % 10 === 0 && progress(false, null);
    // Parameter changes made during the recording apply from the next frame on, as in replay().
    const changes = [...rec.settings];
    this.preFrameTap = (f) => {
      while (changes.length && changes[0]!.t < f.t) this.pipeline.updateSettings(changes.shift()!.patch);
    };
    try {
      // Also settles when the replay is stopped early (pause, stop): ReplaySource calls onDone.
      await new Promise<void>((resolve) => this.replaceSource(new ReplaySource(rec.frames, { speed, onDone: resolve }), false));
    } finally {
      this.eventTap = this.frameTap = this.preFrameTap = null;
      release();
    }
    progress(true, done < total ? null : diffEvents(rec.events, live).length);
    this.pipeline.resetCalibration();
    this.followSettings();
  }

  /** After a replay: back to the live camera. */
  backToCamera(): void {
    useDev.getState().set({ replay: null });
    if (this.video) void this.start(this.video);
  }

  private eventTap: ((e: PipelineEvent) => void) | null = null;
  private frameTap: (() => void) | null = null;
  private preFrameTap: ((frame: FrameObs) => void) | null = null;

  private stopCamera(): void {
    this.source?.stop();
    this.presenter?.clear();
    this.source = null;
    closeCamera(this.stream);
    this.stream = null;
    if (this.video) this.video.srcObject = null;
  }

  private followSettings(): void {
    if (this.unsubscribeSettings) return;
    this.applySettings(useSettings.getState());
    this.unsubscribeSettings = useSettings.subscribe((s) => this.applySettings(s));
  }

  private applySettings(s: Settings): void {
    const patch = { swipe: s.swipe, reverse: s.reverse, preferredHand: s.preferredHand, speaker: s.speaker, farAssist: s.farAssist, openHand: s.openHand, smoothing: s.dev.smoothing, maxPeople: s.maxPeople };
    this.pipeline.updateSettings(patch);
    this.recorder?.write({ type: "settings", t: this.lastT, patch });
    // A different camera or resolution needs a new stream.
    const key = cameraKeyOf(s);
    if (key !== this.cameraKey && this.stream && this.video) {
      this.cameraKey = key;
      this.generation++;
      this.stopCamera();
      void this.start(this.video);
    }
  }

  // ---- Adaptive analysis rate (see governor.ts) ------------------------------------------------

  private governor: GovernorState | null = null;
  private pinnedRate: "full" | null = null;

  /** Frames not analysed because the analysis rate was lowered (nobody in view, no hand). */
  get skippedFrames(): number {
    return this.workerStats?.skipped ?? 0;
  }

  /** Current analysis mode (developer metrics, benchmark). */
  get rateMode(): string {
    return this.forced() ? "full" : (this.governor?.mode ?? "watch");
  }

  /** Benchmark: fixes the analysis rate ("full" = every frame); null = adaptive. */
  pinRate(mode: "full" | null): void {
    this.pinnedRate = mode;
  }

  /**
   * Every frame is analysed while a wizard or Try it is open (they wait for movements and poses),
   * while recording (recordings must show what the camera saw) and when pinned.
   */
  private forced(): boolean {
    return this.pinnedRate === "full" || this.awake > 0 || this.poseRequests > 0 || this.keySuppressions > 0 || this.recorder !== null;
  }

  /** Least time between analysed frames, s; asked by the frame source for every camera frame. */
  private minInterval(): number {
    return this.forced() ? 0 : INTERVAL_S[this.governor?.mode ?? "watch"];
  }

  private updateGovernor(t: number, snapshot: PipelineSnapshot): void {
    const prev = this.governor?.mode;
    this.governor = govern(this.governor, {
      t, hands: snapshot.hands.length, persons: this.personCount, pending: this.pipeline.pending, force: this.forced(),
    });
    if (this.governor.mode !== prev) useEngine.getState().set({ rate: this.governor.mode });
  }

  private onFrame(input: FrameObs, meta: FrameMeta): void {
    const frame = import.meta.env.MODE === "e2e" && this.sceneOverride ? this.sceneOverride(input) : input;
    this.lastT = frame.t;
    this.lastSize = { w: frame.width, h: frame.height };
    this.observations.publish(frame);
    this.recorder?.write(encodeFrame(this.frameIndex++, frame));
    const { paused } = useEngine.getState();
    this.preFrameTap?.(frame);
    const { events, snapshot } = this.pipeline.step(frame, paused);
    for (const e of events) {
      this.recorder?.write({ type: "event", ...toReplayEvent(e) });
      this.eventTap?.(e);
      this.handle(e, meta);
    }
    this.frameTap?.();
    // People seen on one pose frame only (a phantom) must not make the models search for 4 hands.
    this.personCount = snapshot.persons.filter((p) => p.confirmed).length;
    this.checkIdle(frame.t, snapshot.hands.length > 0 || snapshot.persons.length > 0);
    if (events.length && useSettings.getState().sound && this.keySuppressions === 0) this.cue(events);
    this.anyFar = snapshot.persons.some((p) => p.far);
    this.wristCrops = snapshot.wristCrops;
    this.updateGovernor(frame.t, snapshot);
    this.adaptNumHands(frame.t);
    this.updateHandCount(frame);
    this.frames.publish(snapshot);
    this.updateStats(frame.t, meta, snapshot.calibrated);
  }

  private handle(e: PipelineEvent, meta: FrameMeta): void {
    if (e.type === "speaker") {
      this.emit("speaker", { person: e.person, slot: this.pipeline.persons.slotOf(e.person) });
      this.addLog({ ereignis: "sprecher_gewechselt", person: e.person ?? undefined });
      return;
    }
    if (e.type !== "trigger") {
      this.emit(e.type, { person: e.person, slot: this.pipeline.persons.slotOf(e.person), side: e.side });
      this.addLog({ ereignis: e.type, person: e.person || undefined, hand: e.side });
      return;
    }
    const { dev, keyMapping } = useSettings.getState();
    const wischrichtung = e.swipe === "left" ? "links" : "rechts";
    const who = { person: e.person, slot: this.pipeline.persons.slotOf(e.person), side: e.side };
    const finish = () => {
      if (useSettings.getState().sound && this.keySuppressions === 0) playCue(e.command);
      const tKey = performance.now() / 1000;
      const reactionMs = (tKey - e.onset) * 1000;
      this.emit(e.command, { ...who, swipe: e.swipe, reactionMs, detectMs: (tKey - meta.captureTime) * 1000 });
      useDev.getState().addTrigger({ detectMs: (tKey - meta.captureTime) * 1000, reactionMs });
      this.addLog({
        ereignis: "ausgeloest", richtung: e.command, wischrichtung, strecke: e.distance,
        reaktionMs: reactionMs, verarbeitungMs: (tKey - meta.captureTime) * 1000, hand: e.side,
        person: e.person || undefined, detectMs: (tKey - meta.captureTime) * 1000,
      });
    };
    if (dev.dryRun || this.keySuppressions > 0) return finish();
    // Magic Hand itself in front (the operating system says so, see sendSlideKey): while presenting
    // (someone just clicked the bar) the focus goes back to the presentation first, like for the
    // slide buttons. In the main window the key would land in our UI (e.g. flip a segmented
    // control): not sent and not a slide change. The swipe was recognised, though: the arrow says
    // so, and that the key was not sent and why (key_focus carries the command).
    const yieldFirst = useUi.getState().view === "pill";
    sendSlideKey(e.command, keyMapping, this.keyDeps(), { yieldFirst }).then((sent) => {
      if (sent === "sent") return finish();
      this.emit("key_focus", { ...who, swipe: e.swipe, command: e.command });
      this.addLog({ ereignis: "nicht_gesendet_fokus", richtung: e.command, wischrichtung, hand: e.side, person: e.person || undefined });
    }, (err) => {
      // E.g. no Accessibility permission on macOS: not a slide change, so not counted as one,
      // but shown, so nobody waits for a slide that does not come.
      console.error("send_key failed", err);
      this.emit("key_failed", { ...who, swipe: e.swipe, command: e.command });
      this.addLog({ ereignis: "taste_fehlgeschlagen", richtung: e.command, wischrichtung, hand: e.side, person: e.person || undefined });
    });
  }

  /**
   * Previous / next slide from the tray menu (menu bar on macOS). Works while paused and before
   * calibration (no camera needed), sends the same keys as a swipe (keyMapping), and hands the focus
   * back to the presentation first if needed. The bar has no such buttons: on macOS a click on it
   * took the focus from the presentation; the keyboard and a clicker reach it directly.
   */
  async slideKey(command: Command): Promise<void> {
    const { dev, keyMapping, sound } = useSettings.getState();
    // Dry run: everything as usual, only no key leaves the app.
    const deps: SlideKeyDeps = dev.dryRun ? { ...this.keyDeps(), sendKey: async () => undefined } : this.keyDeps();
    try {
      if ((await sendSlideKey(command, keyMapping, deps, { yieldFirst: true })) === "focus") {
        this.emit("key_focus", { manual: true, command });
        this.addLog({ ereignis: "nicht_gesendet_fokus", richtung: command });
        return;
      }
    } catch (err) {
      // E.g. no Accessibility permission on macOS.
      console.error("send_key (tray) failed", err);
      this.emit("key_failed", { manual: true, command });
      this.addLog({ ereignis: "taste_fehlgeschlagen", richtung: command });
      return;
    }
    if (sound) playCue(command);
    this.emit(command, { manual: true });
    this.addLog({ ereignis: "manuell", richtung: command });
  }

  private keyDeps(): SlideKeyDeps {
    return {
      frontmostApp: () => platform.frontmostApp(),
      yieldFocus: () => platform.yieldFocus(),
      sendKey: (c, m) => platform.sendKey(c, m),
      sleep: (ms) => new Promise<void>((r) => window.setTimeout(r, ms)),
    };
  }

  private emit(kind: UiEventKind, extra: Partial<UiEvent> = {}): void {
    const ev: UiEvent = { id: this.nextEventId++, kind, clock: clock(), ...extra };
    useEngine.getState().push(ev);
    this.events.publish(ev);
  }

  private addLog(entry: Omit<LogEntry, "zeit">): void {
    this.log.push({ zeit: localIsoTimestamp(new Date()), ...entry });
  }

  /** Analysed frames per second (smoothed). */
  get analysedFps(): number {
    return this.fps;
  }

  private cameraStats: WorkerStats | null = null;
  private camWindow: { t: number; frames: number } | null = null;
  private camFps: number | null = null;

  /** Frames per second the camera delivers (null: not measured yet, or no live camera). */
  get cameraFps(): number | null {
    return this.camFps;
  }

  /** Camera frame rate over windows of at least 2 s (dim light makes cameras slow down). */
  private measureCamera(t: number): void {
    const st = this.cameraStats;
    if (!st) return;
    if (!this.camWindow || t < this.camWindow.t) {
      this.camWindow = { t, frames: st.cameraFrames };
    } else if (t - this.camWindow.t >= 2) {
      this.camFps = (st.cameraFrames - this.camWindow.frames) / (t - this.camWindow.t);
      this.camWindow = { t, frames: st.cameraFrames };
    }
  }

  private updateStats(t: number, meta: FrameMeta, calibrated: boolean): void {
    if (this.lastFrameAt) this.fps = 0.9 * this.fps + 0.1 / Math.max(t - this.lastFrameAt, 1e-6);
    this.lastFrameAt = t;
    const s = useEngine.getState();
    if (calibrated !== s.calibrated) s.set({ calibrated });
    this.measureCamera(t);
    // The 4 Hz numbers are only shown in the developer tools: no store updates (and re-renders)
    // for them otherwise.
    if (!useSettings.getState().dev.unlocked) return;
    if (t - this.lastStatsAt > 0.25) {
      this.lastStatsAt = t;
      s.set({ fps: this.fps, inferenceMs: meta.inferenceMs, cameraFps: this.camFps, handSearch: this.workerStats?.oneHand ? 1 : this.numHands });
      const w = this.workerStats;
      useDev.getState().addSample({ fps: this.fps, handMs: w ? w.handMs : meta.inferenceMs, pipelineMs: w ? w.pipelineMs : meta.inferenceMs }, w?.dropped ?? 0);
    }
  }
}

/**
 * Opens the chosen camera, or the default one if it is gone (unplugged): otherwise the app would be
 * stuck on "not found", with no picker when only one camera is left. The choice stays stored.
 */
async function openPreferredCamera(s: Settings): Promise<MediaStream> {
  const size = parseResolution(s.camera.resolution);
  if (!s.camera.deviceId) return openCamera(size);
  try {
    return await openCamera({ deviceId: s.camera.deviceId, ...size });
  } catch (err) {
    if (classifyCameraError(err) !== "not-found") throw err;
    console.warn("chosen camera not available, using the default one", err);
    return openCamera(size);
  }
}

const cameraKeyOf = (s: Settings) => `${s.camera.deviceId ?? ""}|${s.camera.resolution}`;
