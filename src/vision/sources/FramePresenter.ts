/**
 * Shows the camera picture in step with the overlays. The live <video> runs ahead of the landmarks
 * by the time a frame needs to be analysed, so the skeleton trailed behind the hand. Instead, each
 * analysed frame is copied when it is sent for analysis and drawn onto a canvas over the video in
 * the same task as its result reaches the overlays: picture and skeleton always match.
 *
 * Frames the adaptive rate does not analyse (nobody in view, no hand up) are shown as well, so the
 * picture stays smooth: at once if nothing older is still being analysed, otherwise one per display
 * refresh after it. Frames dropped because the analysis was busy are never shown: the picture would
 * run ahead of the skeleton again.
 *
 * Copies live in memory only and are reused (MHR08).
 */

/** The parts of a canvas and its 2D context used here (tests pass fakes). */
export interface PresenterCanvas {
  width: number;
  height: number;
  getContext(type: "2d"): PresenterContext | null;
}

export interface PresenterContext {
  drawImage(image: CanvasImageSource | PresenterCanvas, dx: number, dy: number, dw: number, dh: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
}

export interface PresenterOptions {
  /** Creates an off-screen copy buffer. */
  makeBuffer?: () => PresenterCanvas;
  /** Runs `fn` before the next display refresh (requestAnimationFrame). */
  nextFrame?: (fn: () => void) => void;
  /** At most this many copies wait to be shown; later frames are not shown. */
  maxQueued?: number;
}

interface Entry {
  id: number;
  buffer: PresenterCanvas;
  width: number;
  height: number;
  /** Analysed frames are ready once their result is in; skipped frames at once. */
  ready: boolean;
}

/** Copies kept waiting at most: two frames in analysis plus the skipped frames behind them. */
const MAX_QUEUED = 6;

export class FramePresenter {
  /** Frames drawn onto the canvas so far. */
  shown = 0;
  private readonly target: PresenterCanvas;
  private readonly makeBuffer: () => PresenterCanvas;
  private readonly nextFrame: (fn: () => void) => void;
  private readonly maxQueued: number;
  /** Copies in capture order, not shown yet. */
  private queue: Entry[] = [];
  private spare: PresenterCanvas[] = [];
  private nextId = 1;
  private drainScheduled = false;
  /** The canvas shows a frame (cleared = transparent, the live video shows through). */
  private showing = false;
  /** Bumped by clear(): a display refresh scheduled before it must not draw. */
  private epoch = 0;

  constructor(target: PresenterCanvas, opts: PresenterOptions = {}) {
    this.target = target;
    this.makeBuffer = opts.makeBuffer ?? (() => document.createElement("canvas"));
    this.nextFrame = opts.nextFrame ?? ((fn) => requestAnimationFrame(fn));
    this.maxQueued = opts.maxQueued ?? MAX_QUEUED;
  }

  /** Frames waiting to be shown. */
  get queued(): number {
    return this.queue.length;
  }

  /**
   * A frame sent for analysis: copies the source's current picture. Returns the handle for
   * release(), or null if too many copies are waiting (this frame will not be shown).
   */
  hold(source: CanvasImageSource, width: number, height: number): number | null {
    if (this.queue.length >= this.maxQueued) return null;
    const buffer = this.spare.pop() ?? this.makeBuffer();
    if (buffer.width !== width || buffer.height !== height) {
      buffer.width = width;
      buffer.height = height;
    }
    buffer.getContext("2d")?.drawImage(source, 0, 0, width, height);
    const id = this.nextId++;
    this.queue.push({ id, buffer, width, height, ready: false });
    return id;
  }

  /**
   * The result of a held frame reached the overlays (or the frame failed): shows it now, in the
   * same task, together with its skeleton. Older copies still waiting are dropped. Unknown handles
   * (from before clear()) do nothing.
   */
  release(id: number | null): void {
    if (id === null) return;
    const i = this.queue.findIndex((e) => e.id === id);
    if (i < 0) return;
    const removed = this.queue.splice(0, i + 1);
    const entry = removed.pop()!;
    for (const old of removed) this.recycle(old);
    this.draw(entry.buffer, entry.width, entry.height);
    this.recycle(entry);
    this.scheduleDrain();
  }

  /**
   * A frame that is not analysed (lower analysis rate): drawn straight from the source if nothing
   * older is waiting, otherwise copied and shown after it.
   */
  show(source: CanvasImageSource, width: number, height: number): void {
    if (!this.queue.length) {
      this.draw(source, width, height);
      return;
    }
    const id = this.hold(source, width, height);
    const entry = id === null ? null : this.queue[this.queue.length - 1]!;
    if (entry) entry.ready = true;
  }

  /** Forgets every waiting copy and clears the canvas, so the live video shows again. */
  clear(): void {
    this.epoch++;
    this.drainScheduled = false;
    for (const e of this.queue) this.recycle(e);
    this.queue = [];
    if (this.showing) {
      this.target.getContext("2d")?.clearRect(0, 0, this.target.width, this.target.height);
      this.showing = false;
    }
  }

  /** Ready copies at the front (skipped frames behind a released one): one per display refresh. */
  private scheduleDrain(): void {
    if (this.drainScheduled || !this.queue[0]?.ready) return;
    this.drainScheduled = true;
    const epoch = this.epoch;
    this.nextFrame(() => {
      if (epoch !== this.epoch) return;
      this.drainScheduled = false;
      const entry = this.queue[0];
      if (!entry?.ready) return;
      this.queue.shift();
      this.draw(entry.buffer, entry.width, entry.height);
      this.recycle(entry);
      this.scheduleDrain();
    });
  }

  private draw(image: CanvasImageSource | PresenterCanvas, width: number, height: number): void {
    const t = this.target;
    if (t.width !== width || t.height !== height) {
      t.width = width;
      t.height = height;
    }
    t.getContext("2d")?.drawImage(image, 0, 0, width, height);
    this.showing = true;
    this.shown++;
  }

  private recycle(e: Entry): void {
    if (this.spare.length < this.maxQueued) this.spare.push(e.buffer);
  }
}
