// Thin wrappers around the Rust commands. In a plain browser (pnpm dev, Playwright) they fall back
// to harmless stand-ins so the UI can be developed and tested without the native shell.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { FrontApp } from "../core/focus/classify.ts";
import type { Command } from "../core/types.ts";

export type KeyMapping = "arrows" | "page";
export type PermissionState = "granted" | "denied" | "not-needed";
/**
 * "toggle": hide or show the bar (tray click while presenting); "show": show it (it was asked to);
 * "prev" / "next": change the slide without gestures.
 */
export type TrayAction = "pause" | "recalibrate" | "toggle" | "show" | "prev" | "next";

export interface TrayLabels {
  prev: string;
  next: string;
  pause: string;
  show: string;
  /** "Hide bar" / "Show bar" while presenting, "" otherwise (the menu item is then disabled). */
  toggle: string;
  recalibrate: string;
  quit: string;
  tooltip: string;
}

export interface Platform {
  readonly native: boolean;
  sendKey(command: Command, mapping: KeyMapping): Promise<void>;
  accessibilityStatus(): Promise<PermissionState>;
  requestAccessibility(): Promise<PermissionState>;
  openAccessibilitySettings(): Promise<void>;
  openCameraSettings(): Promise<void>;
  /** Relaunches the app (a newly granted macOS permission may only apply to a new process). */
  restartApp(): Promise<void>;
  /** Lets the user pick a location and saves the text there. Returns the path, or null if cancelled. */
  saveTextFile(defaultName: string, extension: string, contents: string): Promise<string | null>;
  saveBinaryFile(defaultName: string, bytes: Uint8Array): Promise<string | null>;
  /** Morphs the main window into the presenter pill (or back). */
  setPillMode(pill: boolean, width: number, height: number): Promise<void>;
  /**
   * Hidden bar: the window stays where it is (a hidden window stops the camera loop) but lets every
   * click through. Only applies while presenting.
   */
  setPillGhost(ghost: boolean): Promise<void>;
  /** Ends the app. Close the camera first. */
  quitApp(): Promise<void>;
  /** Gives keyboard focus back to the app behind us (the presentation). */
  yieldFocus(): Promise<void>;
  updateTray(labels: TrayLabels): Promise<void>;
  /** Registers the global pause shortcut ("" disables it). Rejects if it is invalid or taken. */
  setPauseShortcut(accelerator: string): Promise<void>;
  /**
   * The app that currently receives keystrokes (null if unknown), as the operating system sees it.
   * The only reliable answer to "would a key land in Magic Hand itself?": document.hasFocus() can
   * stay true after a click into the presentation.
   */
  frontmostApp(): Promise<FrontApp | null>;
  onTrayAction(fn: (action: TrayAction) => void): () => void;
  onPauseShortcut(fn: () => void): () => void;
}

/** Subscribes to a Tauri event and returns a synchronous unsubscribe. */
function subscribe<T>(event: string, fn: (payload: T) => void): () => void {
  let off: (() => void) | null = null;
  let cancelled = false;
  void listen<T>(event, (e) => fn(e.payload)).then((u) => (cancelled ? u() : (off = u)));
  return () => {
    cancelled = true;
    off?.();
  };
}

const native: Platform = {
  native: true,
  sendKey: (command, mapping) => invoke("send_key", { command, mapping }),
  accessibilityStatus: () => invoke("accessibility_status"),
  requestAccessibility: () => invoke("request_accessibility"),
  openAccessibilitySettings: () => invoke("open_accessibility_settings"),
  openCameraSettings: () => invoke("open_camera_settings"),
  restartApp: () => invoke("restart_app"),
  saveTextFile: (defaultName, extension, contents) =>
    invoke("save_text_file", { defaultName, extension, contents }),
  saveBinaryFile: (defaultName, bytes) => invoke("save_binary_file", bytes, { headers: { "x-file-name": defaultName } }),
  setPillMode: (pill, width, height) => invoke("set_pill_mode", { pill, width, height }),
  setPillGhost: (ghost) => invoke("set_pill_ghost", { ghost }),
  quitApp: () => invoke("quit_app"),
  yieldFocus: () => invoke("yield_focus"),
  updateTray: (labels) => invoke("update_tray", { labels }),
  setPauseShortcut: (accelerator) => invoke("set_pause_shortcut", { accelerator }),
  frontmostApp: () => invoke("frontmost_app"),
  onTrayAction: (fn) => subscribe<TrayAction>("tray-action", fn),
  onPauseShortcut: (fn) => subscribe<null>("shortcut-pause", () => fn()),
};

/** Keys sent in browser mode, for tests (window.__sentKeys), and their key mapping (window.__sentKeyMappings). */
const sentKeys: Command[] = [];
const sentKeyMappings: KeyMapping[] = [];
/** Tray listeners in browser mode; tests click the tray with window.__trayAction(action). */
const trayListeners = new Set<(action: TrayAction) => void>();
/** What the browser stand-ins record for tests (window.__pillGhost, window.__quit). */
type BrowserRecord = { __pillGhost?: boolean; __quit?: boolean };

const browser: Platform = {
  native: false,
  sendKey: async (command, mapping) => {
    sentKeys.push(command);
    sentKeyMappings.push(mapping);
  },
  accessibilityStatus: async () => "not-needed",
  requestAccessibility: async () => "not-needed",
  openAccessibilitySettings: async () => {},
  openCameraSettings: async () => {},
  restartApp: async () => location.reload(),
  saveTextFile: async (defaultName, _extension, contents) => {
    const url = URL.createObjectURL(new Blob([contents], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: defaultName });
    a.click();
    URL.revokeObjectURL(url);
    return defaultName;
  },
  saveBinaryFile: async (defaultName, bytes) => {
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/gzip" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: defaultName });
    a.click();
    URL.revokeObjectURL(url);
    return defaultName;
  },
  setPillMode: async () => {},
  setPillGhost: async (ghost) => {
    (window as BrowserRecord).__pillGhost = ghost;
  },
  quitApp: async () => {
    (window as BrowserRecord).__quit = true;
  },
  // e2e tests set window.__appBehind: giving the focus away brings it to the front, as the
  // presentation behind the bar would.
  yieldFocus: async () => {
    const w = window as unknown as { __frontmostApp?: FrontApp; __appBehind?: FrontApp };
    if (w.__appBehind) w.__frontmostApp = w.__appBehind;
  },
  updateTray: async () => {},
  // e2e tests set window.__shortcutTaken to simulate another app owning the shortcut.
  setPauseShortcut: async () => {
    if ((window as unknown as { __shortcutTaken?: boolean }).__shortcutTaken) throw new Error("shortcut taken");
  },
  // e2e tests set window.__frontmostApp to simulate another app in front, or Magic Hand itself.
  frontmostApp: async () => (window as unknown as { __frontmostApp?: FrontApp }).__frontmostApp ?? null,
  onTrayAction: (fn) => {
    trayListeners.add(fn);
    return () => void trayListeners.delete(fn);
  },
  onPauseShortcut: () => () => {},
};

export const platform: Platform = isTauri() ? native : browser;

if (import.meta.env.MODE === "e2e") {
  const w = window as unknown as { __sentKeys: Command[]; __sentKeyMappings: KeyMapping[]; __trayAction: (a: TrayAction) => void };
  w.__sentKeys = sentKeys;
  w.__sentKeyMappings = sentKeyMappings;
  w.__trayAction = (a) => trayListeners.forEach((fn) => fn(a));
}
