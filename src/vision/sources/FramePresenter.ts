/**
 * Shows the camera picture in step with the overlays. The live <video> runs ahead of the landmarks
 * by the time a frame needs to be analysed, so the skeleton trailed behind the hand. Instead, each
 * analysed frame is copied when it is sent for analysis and drawn onto a canvas over the video in
 * the same task as its result reaches the overlays: picture and skeleton always match.
 *
 * Only analysed frames are shown. Frames dropped because the analysis was busy are not: the
 * picture would run ahead of the skeleton again. Copies live in memory only and are reused (MHR08).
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
  /** At most this many copies wait for their result; later frames are not shown. */
  maxQueued?: number;
  /** The canvas starts or stops showing a picture (the live video under it can be shrunk meanwhile). */
  onShowing?: (showing: boolean) => void;
}

interface Entry {
  id: number;
  buffer: PresenterCanvas;
  width: number;
  height: number;
}

/** Two frames are analysed at once (WorkerSource); a little slack for results that come late. */
const MAX_QUEUED = 4;

export class FramePresenter {
  /** Frames drawn onto the canvas so far. */
  shown = 0;
  private readonly target: PresenterCanvas;
  private readonly makeBuffer: () => PresenterCanvas;
  private readonly maxQueued: number;
  private readonly onShowing: (showing: boolean) => void;
  /** Copies in capture order, waiting for their result. */
  private queue: Entry[] = [];
  private spare: PresenterCanvas[] = [];
  private nextId = 1;
  /** The canvas shows a frame (cleared = transparent, the live video shows through). */
  private showing = false;

  constructor(target: PresenterCanvas, opts: PresenterOptions = {}) {
    this.target = target;
    this.makeBuffer = opts.makeBuffer ?? (() => document.createElement("canvas"));
    this.maxQueued = opts.maxQueued ?? MAX_QUEUED;
    this.onShowing = opts.onShowing ?? (() => undefined);
  }

  /** Copies waiting for their result. */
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
    this.queue.push({ id, buffer, width, height });
    return id;
  }

  /**
   * The result of a held frame reached the overlays (or the frame failed): shows it now, in the
   * same task, together with its skeleton. Older copies still waiting are dropped (their results
   * would be older than what is shown). Unknown handles (shown already, or from before clear()) do
   * nothing.
   */
  release(id: number | null): void {
    if (id === null) return;
    const i = this.queue.findIndex((e) => e.id === id);
    if (i < 0) return;
    const removed = this.queue.splice(0, i + 1);
    const entry = removed.pop()!;
    for (const old of removed) this.recycle(old);
    const t = this.target;
    if (t.width !== entry.width || t.height !== entry.height) {
      t.width = entry.width;
      t.height = entry.height;
    }
    t.getContext("2d")?.drawImage(entry.buffer, 0, 0, entry.width, entry.height);
    if (!this.showing) {
      this.showing = true;
      this.onShowing(true);
    }
    this.shown++;
    this.recycle(entry);
  }

  /** Forgets every waiting copy and clears the canvas, so the live video shows again. */
  clear(): void {
    for (const e of this.queue) this.recycle(e);
    this.queue = [];
    if (this.showing) {
      this.target.getContext("2d")?.clearRect(0, 0, this.target.width, this.target.height);
      this.showing = false;
      this.onShowing(false);
    }
  }

  private recycle(e: Entry): void {
    if (this.spare.length < this.maxQueued) this.spare.push(e.buffer);
  }
}
