import { FramePresenter, type PresenterCanvas, type PresenterContext } from "../../src/vision/sources/FramePresenter.ts";

/**
 * A "picture" is a label: drawing copies the label of the source onto the canvas, so a test can see
 * which camera frame a canvas shows.
 */
class FakeCanvas implements PresenterCanvas {
  label: string | null = null;
  draws = 0;
  clears = 0;
  private w = 0;
  private h = 0;
  get width() { return this.w; }
  set width(v: number) { this.w = v; this.label = null; }
  get height() { return this.h; }
  set height(v: number) { this.h = v; this.label = null; }
  getContext(): PresenterContext {
    return {
      drawImage: (img) => {
        this.label = (img as unknown as { label: string | null }).label;
        this.draws++;
      },
      clearRect: () => {
        this.label = null;
        this.clears++;
      },
    };
  }
}

/** The camera: its current picture is a label. */
const frame = (label: string) => ({ label }) as unknown as CanvasImageSource;

let target: FakeCanvas;
let buffers: FakeCanvas[];
let refreshes: (() => void)[];
let presenter: FramePresenter;
const refresh = () => refreshes.splice(0).forEach((fn) => fn());

beforeEach(() => {
  target = new FakeCanvas();
  buffers = [];
  refreshes = [];
  presenter = new FramePresenter(target, {
    makeBuffer: () => {
      const b = new FakeCanvas();
      buffers.push(b);
      return b;
    },
    nextFrame: (fn) => refreshes.push(fn),
  });
});

describe("FramePresenter", () => {
  it("shows an analysed frame only when its result is released, then the next one", () => {
    const a = presenter.hold(frame("f1"), 640, 480);
    const b = presenter.hold(frame("f2"), 640, 480);
    expect(target.label).toBeNull(); // nothing yet: the live video shows through
    presenter.release(a);
    expect(target.label).toBe("f1");
    expect([target.width, target.height]).toEqual([640, 480]);
    presenter.release(b);
    expect(target.label).toBe("f2");
    expect(presenter.shown).toBe(2);
    expect(presenter.queued).toBe(0);
  });

  it("copies the picture at hold time, not at release time", () => {
    const a = presenter.hold(frame("f1"), 640, 480);
    presenter.show(frame("f2"), 640, 480); // the camera moved on meanwhile
    presenter.release(a);
    expect(target.label).toBe("f1");
  });

  it("draws a skipped frame straight away when nothing is waiting", () => {
    presenter.show(frame("f1"), 640, 480);
    expect(target.label).toBe("f1");
    expect(buffers).toHaveLength(0); // no copy needed
  });

  it("keeps skipped frames behind an analysed one and shows them one per display refresh after it", () => {
    const a = presenter.hold(frame("f1"), 640, 480);
    presenter.show(frame("f2"), 640, 480);
    presenter.show(frame("f3"), 640, 480);
    expect(target.label).toBeNull();
    presenter.release(a);
    expect(target.label).toBe("f1"); // with its skeleton, in the same task
    refresh();
    expect(target.label).toBe("f2");
    refresh();
    expect(target.label).toBe("f3");
    refresh();
    expect(target.label).toBe("f3");
    expect(presenter.queued).toBe(0);
  });

  it("stops at the next analysed frame that is still being analysed", () => {
    const a = presenter.hold(frame("f1"), 640, 480);
    presenter.show(frame("f2"), 640, 480);
    const c = presenter.hold(frame("f3"), 640, 480);
    presenter.release(a);
    refresh();
    expect(target.label).toBe("f2");
    refresh();
    expect(target.label).toBe("f2"); // f3 waits for its result
    presenter.release(c);
    expect(target.label).toBe("f3");
  });

  it("drops older copies still waiting when a newer analysed frame is released", () => {
    const a = presenter.hold(frame("f1"), 640, 480);
    presenter.show(frame("f2"), 640, 480);
    const c = presenter.hold(frame("f3"), 640, 480);
    presenter.release(c); // e.g. f1 failed without a release
    expect(target.label).toBe("f3");
    expect(presenter.queued).toBe(0);
    presenter.release(a); // gone: nothing happens
    expect(target.label).toBe("f3");
    refresh();
    expect(target.label).toBe("f3");
  });

  it("clear() empties the canvas, forgets waiting copies and ignores their late results", () => {
    const a = presenter.hold(frame("f1"), 640, 480);
    presenter.show(frame("f0"), 640, 480);
    presenter.release(a);
    expect(target.label).toBe("f1");
    const b = presenter.hold(frame("f2"), 640, 480);
    presenter.clear();
    expect(target.label).toBeNull();
    expect(target.clears).toBe(1);
    presenter.release(b);
    refresh();
    expect(target.label).toBeNull();
    presenter.clear(); // already clear: no work
    expect(target.clears).toBe(1);
  });

  it("does not let a display refresh scheduled before clear() draw afterwards", () => {
    const a = presenter.hold(frame("f1"), 640, 480);
    presenter.show(frame("f2"), 640, 480);
    presenter.release(a);
    presenter.clear();
    refresh();
    expect(target.label).toBeNull();
  });

  it("holds at most maxQueued copies; frames beyond are not shown", () => {
    const small = new FramePresenter(target, { makeBuffer: () => new FakeCanvas(), nextFrame: (fn) => refreshes.push(fn), maxQueued: 2 });
    expect(small.hold(frame("f1"), 640, 480)).not.toBeNull();
    expect(small.hold(frame("f2"), 640, 480)).not.toBeNull();
    expect(small.hold(frame("f3"), 640, 480)).toBeNull();
    small.show(frame("f4"), 640, 480);
    expect(small.queued).toBe(2);
    small.release(null); // a frame that was not held
    expect(target.label).toBeNull();
  });

  it("reuses copy buffers and follows a change of camera size", () => {
    for (let i = 0; i < 5; i++) presenter.release(presenter.hold(frame(`f${i}`), 640, 480));
    expect(buffers).toHaveLength(1);
    presenter.release(presenter.hold(frame("hd"), 1280, 720));
    expect(target.label).toBe("hd");
    expect([target.width, target.height]).toEqual([1280, 720]);
    expect([buffers[0]!.width, buffers[0]!.height]).toEqual([1280, 720]);
  });
});
