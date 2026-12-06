import { FramePresenter, type PresenterCanvas, type PresenterContext } from "../../src/vision/sources/FramePresenter.ts";

/**
 * A "picture" is a label: drawing copies the label of the source onto the canvas, so a test can see
 * which camera frame a canvas shows.
 */
class FakeCanvas implements PresenterCanvas {
  label: string | null = null;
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
let presenter: FramePresenter;

beforeEach(() => {
  target = new FakeCanvas();
  buffers = [];
  presenter = new FramePresenter(target, {
    makeBuffer: () => {
      const b = new FakeCanvas();
      buffers.push(b);
      return b;
    },
  });
});

describe("FramePresenter", () => {
  it("shows an analysed frame only when its result is released", () => {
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
    const camera = { label: "f1" };
    const a = presenter.hold(camera as unknown as CanvasImageSource, 640, 480);
    camera.label = "f2"; // the camera moved on while the frame was analysed
    presenter.release(a);
    expect(target.label).toBe("f1");
  });

  it("drops older copies still waiting when a newer frame is released, and ignores them later", () => {
    const a = presenter.hold(frame("f1"), 640, 480);
    const b = presenter.hold(frame("f2"), 640, 480);
    presenter.release(b); // e.g. f1's result never came
    expect(target.label).toBe("f2");
    expect(presenter.queued).toBe(0);
    presenter.release(a);
    presenter.release(b); // a second release of the same frame
    expect(target.label).toBe("f2");
    expect(presenter.shown).toBe(1);
  });

  it("clear() empties the canvas, forgets waiting copies and ignores their late results", () => {
    presenter.release(presenter.hold(frame("f1"), 640, 480));
    expect(target.label).toBe("f1");
    const b = presenter.hold(frame("f2"), 640, 480);
    presenter.clear();
    expect(target.label).toBeNull();
    expect(target.clears).toBe(1);
    presenter.release(b);
    expect(target.label).toBeNull();
    presenter.clear(); // already clear: no work
    expect(target.clears).toBe(1);
  });

  it("reports when the canvas starts and stops showing a picture (once each)", () => {
    const calls: boolean[] = [];
    const p = new FramePresenter(target, { makeBuffer: () => new FakeCanvas(), onShowing: (on) => calls.push(on) });
    p.clear(); // nothing shown yet
    p.release(p.hold(frame("f1"), 640, 480));
    p.release(p.hold(frame("f2"), 640, 480));
    p.clear();
    p.clear();
    p.release(p.hold(frame("f3"), 640, 480));
    expect(calls).toEqual([true, false, true]);
  });

  it("holds at most maxQueued copies; frames beyond are not shown", () => {
    const small = new FramePresenter(target, { makeBuffer: () => new FakeCanvas(), maxQueued: 2 });
    expect(small.hold(frame("f1"), 640, 480)).not.toBeNull();
    expect(small.hold(frame("f2"), 640, 480)).not.toBeNull();
    expect(small.hold(frame("f3"), 640, 480)).toBeNull();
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
