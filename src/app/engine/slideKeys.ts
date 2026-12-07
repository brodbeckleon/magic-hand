import { classifyFocus, type FrontApp } from "../../core/focus/classify.ts";
import type { Command } from "../../core/types.ts";
import type { KeyMapping } from "../../platform/index.ts";

/** What sendSlideKey needs from the platform (tests pass fakes). */
export interface SlideKeyDeps {
  /** Native shell: keys go to the frontmost app (the browser stand-in only records them). */
  native: boolean;
  frontmostApp(): Promise<FrontApp | null>;
  yieldFocus(): Promise<void>;
  sendKey(command: Command, mapping: KeyMapping): Promise<void>;
  sleep(ms: number): Promise<void>;
}

/** How long to wait for the presentation to get the focus back after yielding it, ms. */
export const FOCUS_WAIT_MS = 600;
const FOCUS_POLL_MS = 50;

/**
 * Sends a slide key from a button (presenting bar, tray menu): the path without gestures. Clicking
 * the bar activates Magic Hand on macOS (on Windows the tray menu does), and a key sent then would
 * land in our own window. So if Magic Hand itself is in front, the focus goes back to the
 * presentation first, and the key is sent once it is there. Returns "focus" (nothing sent) if the
 * focus did not come back in time.
 */
export async function sendSlideKey(command: Command, mapping: KeyMapping, deps: SlideKeyDeps): Promise<"sent" | "focus"> {
  if (deps.native && classifyFocus(await deps.frontmostApp()) === "self") {
    await deps.yieldFocus();
    let waited = 0;
    while (classifyFocus(await deps.frontmostApp()) === "self") {
      if (waited >= FOCUS_WAIT_MS) return "focus";
      await deps.sleep(FOCUS_POLL_MS);
      waited += FOCUS_POLL_MS;
    }
  }
  await deps.sendKey(command, mapping);
  return "sent";
}
