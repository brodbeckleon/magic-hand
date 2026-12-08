import { classifyFocus, type FrontApp } from "../../core/focus/classify.ts";
import type { Command } from "../../core/types.ts";
import type { KeyMapping } from "../../platform/index.ts";

/** What sendSlideKey needs from the platform (tests pass fakes). */
export interface SlideKeyDeps {
  /** The app that receives keystrokes, as the operating system sees it. */
  frontmostApp(): Promise<FrontApp | null>;
  yieldFocus(): Promise<void>;
  sendKey(command: Command, mapping: KeyMapping): Promise<void>;
  sleep(ms: number): Promise<void>;
}

/** How long to wait for the presentation to get the focus back after yielding it, ms. */
export const FOCUS_WAIT_MS = 600;
const FOCUS_POLL_MS = 50;

/**
 * Sends a slide key unless it would land in Magic Hand itself. Returns "focus" (nothing sent) then.
 *
 * Whether Magic Hand is in front is asked of the operating system (the frontmost app), never of
 * the webview: document.hasFocus() could stay true after a click into the presentation, on macOS
 * and on Windows, and then every swipe was dropped while the keyboard worked fine.
 *
 * `yieldFirst`: if Magic Hand is in front, give the focus back to the presentation, wait for it and
 * send then. For the tray menu's slide items (on Windows the tray menu activates Magic Hand) and for
 * swipes while presenting (someone just clicked the bar). Off for swipes in the main window: there
 * Magic Hand in front is what the user is looking at, and the key would land in its own UI.
 */
export async function sendSlideKey(
  command: Command,
  mapping: KeyMapping,
  deps: SlideKeyDeps,
  { yieldFirst }: { yieldFirst: boolean },
): Promise<"sent" | "focus"> {
  if (classifyFocus(await deps.frontmostApp()) === "self") {
    if (!yieldFirst) return "focus";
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
