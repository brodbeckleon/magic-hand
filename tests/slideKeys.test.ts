import { FOCUS_WAIT_MS, sendSlideKey, type SlideKeyDeps } from "../src/app/engine/slideKeys.ts";
import type { FrontApp } from "../src/core/focus/classify.ts";

const SELF: FrontApp = { name: "Magic Hand", id: "ch.zhaw.magichand" };
const KEYNOTE: FrontApp = { name: "Keynote", id: "com.apple.iWork.Keynote" };

/** Fake platform: the frontmost app changes after `focusBackAfter` polls once the focus was yielded. */
function fake(front: FrontApp | null, opts: { focusBackAfter?: number } = {}) {
  const log: string[] = [];
  let yielded = false;
  let polls = 0;
  const deps: SlideKeyDeps = {
    frontmostApp: async () => {
      if (yielded && front === SELF && ++polls > (opts.focusBackAfter ?? 0)) return KEYNOTE;
      return front;
    },
    yieldFocus: async () => {
      yielded = true;
      log.push("yield");
    },
    sendKey: async (c, m) => void log.push(`key ${c} ${m}`),
    sleep: async (ms) => void log.push(`sleep ${ms}`),
  };
  return { deps, log };
}

/** Slide buttons and swipes while presenting hand the focus back; swipes in the main window do not. */
const BUTTON = { yieldFirst: true };
const MAIN_WINDOW_SWIPE = { yieldFirst: false };

describe("sendSlideKey", () => {
  it("sends at once when the presentation (or any other app) is in front", async () => {
    const { deps, log } = fake(KEYNOTE);
    expect(await sendSlideKey("next", "arrows", deps, BUTTON)).toBe("sent");
    expect(log).toEqual(["key next arrows"]);
  });

  it("uses the key mapping from the settings", async () => {
    const { deps, log } = fake(null);
    await sendSlideKey("prev", "page", deps, BUTTON);
    expect(log).toEqual(["key prev page"]);
  });

  it("gives the focus back first when Magic Hand itself is in front, then sends", async () => {
    const { deps, log } = fake(SELF, { focusBackAfter: 2 });
    expect(await sendSlideKey("next", "arrows", deps, BUTTON)).toBe("sent");
    expect(log).toEqual(["yield", "sleep 50", "sleep 50", "key next arrows"]);
  });

  it("sends nothing if the focus does not come back in time", async () => {
    const { deps, log } = fake(SELF, { focusBackAfter: Infinity });
    expect(await sendSlideKey("next", "arrows", deps, BUTTON)).toBe("focus");
    expect(log[0]).toBe("yield");
    expect(log).not.toContain("key next arrows");
    expect(log.filter((l) => l.startsWith("sleep")).length).toBe(FOCUS_WAIT_MS / 50);
  });

  it("a swipe in the main window with Magic Hand in front: nothing sent, the focus stays", async () => {
    const { deps, log } = fake(SELF, { focusBackAfter: 0 });
    expect(await sendSlideKey("next", "arrows", deps, MAIN_WINDOW_SWIPE)).toBe("focus");
    expect(log).toEqual([]);
  });

  it("a swipe in the main window with the presentation in front is sent", async () => {
    const { deps, log } = fake(KEYNOTE);
    expect(await sendSlideKey("prev", "arrows", deps, MAIN_WINDOW_SWIPE)).toBe("sent");
    expect(log).toEqual(["key prev arrows"]);
  });

  it("asks the operating system on every key, not a remembered answer", async () => {
    let front: FrontApp | null = SELF;
    const log: string[] = [];
    const deps: SlideKeyDeps = {
      frontmostApp: async () => front,
      yieldFocus: async () => void log.push("yield"),
      sendKey: async (c) => void log.push(`key ${c}`),
      sleep: async () => undefined,
    };
    expect(await sendSlideKey("next", "arrows", deps, MAIN_WINDOW_SWIPE)).toBe("focus");
    front = { name: "Microsoft PowerPoint", id: "com.microsoft.Powerpoint" }; // clicked into it
    expect(await sendSlideKey("next", "arrows", deps, MAIN_WINDOW_SWIPE)).toBe("sent");
    expect(log).toEqual(["key next"]);
  });
});
