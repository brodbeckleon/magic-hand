// Smoke test of the real native app (Linux, WebKitGTK) via tauri-driver:
//   Xvfb :99 & DISPLAY=:99 tauri-driver & DISPLAY=:99 pnpm exec tsx tests/native/smoke.ts <app-binary>
// Checks the Rust side the browser tests cannot: IPC commands, the settings store on disk, the
// window morphing into the pill (and hiding it without stopping the page), real keystrokes
// arriving (enigo -> X11), and Quit ending the process cleanly.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const binary = process.argv[2];
if (!binary) throw new Error("usage: smoke.ts <path to magic-hand binary>");
// The app runs through a wrapper that records its exit code, so the Quit check can read it.
const exitFile = join(tmpdir(), `magic-hand-smoke-exit-${process.pid}`);
const app = join(tmpdir(), `magic-hand-smoke-${process.pid}.sh`);
rmSync(exitFile, { force: true });
writeFileSync(app, `#!/bin/sh\n"${resolve(binary)}" "$@"\necho $? > "${exitFile}"\n`, { mode: 0o755 });
const WD = "http://127.0.0.1:4444";

/** One WebDriver command; T is the shape that command returns. */
async function wd<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(WD + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = (await r.json()) as { value: T };
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(j.value).slice(0, 300)}`);
  return j.value;
}

const results: [string, boolean, string?][] = [];
const check = (name: string, ok: boolean, detail?: string) => {
  results.push([name, ok, detail]);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Rect = { x: number; y: number; width: number; height: number };
type Invoked = { ok?: unknown; err?: string };

const session = await wd<{ sessionId: string }>("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: app } } } });
const sid: string = session.sessionId;
const S = (p: string) => `/session/${sid}${p}`;
const exec = <T = unknown>(script: string, args: unknown[] = []) => wd<T>("POST", S("/execute/sync"), { script, args });
const execAsync = <T = unknown>(script: string, args: unknown[] = []) => wd<T>("POST", S("/execute/async"), { script, args });
const invoke = (cmd: string, payload: object = {}) =>
  execAsync<Invoked>(`const done = arguments[arguments.length - 1];
    window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then((v) => done({ ok: v === undefined ? null : v }), (e) => done({ err: String(e) }));`, [cmd, payload]);
async function find(css: string, timeoutMs = 20000): Promise<string | null> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const el = await wd<Record<string, string>>("POST", S("/element"), { using: "css selector", value: css });
      return Object.values(el)[0]!;
    } catch {
      await sleep(300);
    }
  }
  return null;
}

try {
  check("native shell exposes IPC", (await exec("return !!window.__TAURI_INTERNALS__")) === true);

  // With a camera the setup wizard opens; without one (Xvfb) the camera error is shown instead.
  const first = await find("[data-testid=wizard-firstRun], [data-testid=camera-error]", 30000);
  check("first start: setup wizard or a helpful camera message", !!first);
  const skip = await find("[data-testid=wizard-skip-all]", 1000);
  if (skip) await wd("POST", S(`/element/${skip}/click`), {});
  check("main view with toolbar", !!(await find("[data-testid=toolbar]")));

  // Settings store: a change is written to settings.json (the only file the app stores).
  const prefs = await find("[data-testid=open-preferences]");
  await wd("POST", S(`/element/${prefs}/click`), {});
  // The sheet slides in: a click during the animation can miss, so click until "Left" is selected.
  const left = await find("[data-testid=pref-hand] [role=radio]");
  for (let i = 0; i < 10; i++) {
    await wd("POST", S(`/element/${left}/click`), {});
    await sleep(300);
    if ((await wd<string | null>("GET", S(`/element/${left}/attribute/aria-checked`))) === "true") break;
  }
  // Saving is debounced: wait for the file to show the change instead of a fixed time.
  const candidates = [".local/share", ".config"].map((d) => join(homedir(), d, "ch.zhaw.magichand", "settings.json"));
  const stored = () => {
    const f = candidates.find(existsSync);
    try {
      return { file: f, hand: f ? JSON.parse(readFileSync(f, "utf8")).settings?.preferredHand : undefined };
    } catch {
      return { file: f, hand: undefined }; // read while being written
    }
  };
  let saved = stored();
  for (let t = 0; t < 8000 && saved.hand !== "left"; t += 250) {
    await sleep(250);
    saved = stored();
  }
  check("settings.json written", !!saved.file, saved.file);
  if (saved.file) check("the change is persisted", saved.hand === "left", `preferredHand=${saved.hand}`);

  const ax = await invoke("accessibility_status");
  check("accessibility_status", ax.ok === "not-needed", JSON.stringify(ax));
  const front = await invoke("frontmost_app");
  check("frontmost_app answers", "ok" in front, JSON.stringify(front));
  check("update_tray", "ok" in (await invoke("update_tray", { labels: { prev: "<", next: ">", pause: "P", show: "S", toggle: "H", recalibrate: "R", quit: "Q", tooltip: "T" } })));
  check("update_tray without the slide items (older frontend)", "ok" in (await invoke("update_tray", { labels: { pause: "P", show: "S", toggle: "H", recalibrate: "R", quit: "Q", tooltip: "T" } })));
  check("update_tray without the bar toggle (not presenting)", "ok" in (await invoke("update_tray", { labels: { pause: "P", show: "S", recalibrate: "R", quit: "Q", tooltip: "T" } })));
  const sc = await invoke("set_pause_shortcut", { accelerator: "CmdOrCtrl+Alt+P" });
  check("set_pause_shortcut", "ok" in sc || /already|register/i.test(sc.err ?? ""), JSON.stringify(sc));
  const bad = await invoke("set_pause_shortcut", { accelerator: "Nope+++" });
  check("invalid shortcut is rejected", "err" in bad, JSON.stringify(bad));

  // Real keystroke: enigo posts an X11 key event that arrives in our own (focused) window.
  await exec("window.__keys = []; window.addEventListener('keydown', (e) => window.__keys.push(e.key));");
  await exec("document.body.focus()");
  const sent = await invoke("send_key", { command: "next", mapping: "arrows" });
  await sleep(500);
  const keys = await exec<string[]>("return window.__keys");
  check("send_key reaches the focused window (ArrowRight)", "ok" in sent && keys.includes("ArrowRight"), `${JSON.stringify(sent)} keys=${JSON.stringify(keys)}`);
  await invoke("send_key", { command: "prev", mapping: "page" });
  await sleep(500);
  check("page mapping sends PageUp", (await exec<string[]>("return window.__keys")).includes("PageUp"));
  // Presenting without gestures, without a camera (CI has none): the tray's "Next slide" /
  // "Previous slide" entries, emitted the way tray.rs does (tray-action), go through the frontend
  // (Engine.slideKey -> send_key, keyMapping "arrows") and arrive as real keystrokes.
  for (const [action, key] of [["next", "ArrowRight"], ["prev", "ArrowLeft"]] as const) {
    await exec("window.__keys = []; document.body.focus()");
    const emitted = await invoke("plugin:event|emit", { event: "tray-action", payload: action });
    await sleep(800);
    const got = await exec<string[]>("return window.__keys");
    check(`tray "${action}" sends a real key through the frontend (${key})`, "ok" in emitted && got.includes(key), `${JSON.stringify(emitted)} keys=${JSON.stringify(got)}`);
  }

  // Pill: the same window shrinks to a small always-on-top bar and comes back.
  const before = await wd<Rect>("GET", S("/window/rect"));
  // Sizes from pillSize(): the bar without camera (with the slide buttons), and the large camera (4:3).
  check("set_pill_mode(true)", "ok" in (await invoke("set_pill_mode", { pill: true, width: 454, height: 64 })));
  await sleep(800);
  const pill = await wd<Rect>("GET", S("/window/rect"));
  check("window is pill-sized", Math.abs(pill.width - 454) < 40 && Math.abs(pill.height - 64) < 40, JSON.stringify(pill));
  // Large floating camera (pillSize("large") for a 4:3 camera).
  await invoke("set_pill_mode", { pill: true, width: 450, height: 406 });
  await sleep(800);
  const large = await wd<Rect>("GET", S("/window/rect"));
  check("window resizes to the large floating camera", Math.abs(large.width - 450) < 40 && Math.abs(large.height - 406) < 40, JSON.stringify(large));
  // Hidden bar: same window, same place, click-through, and the page keeps running (a hidden
  // window would stop the camera loop).
  const shown = await wd<Rect>("GET", S("/window/rect"));
  check("set_pill_ghost(true)", "ok" in (await invoke("set_pill_ghost", { ghost: true })));
  await sleep(500);
  const ghost = await wd<Rect>("GET", S("/window/rect"));
  check("hidden bar keeps the window rect", (["x", "y", "width", "height"] as const).every((k) => Math.abs(ghost[k] - shown[k]) <= 2), `${JSON.stringify(shown)} -> ${JSON.stringify(ghost)}`);
  await exec("window.__raf = 0; const f = () => { window.__raf++; requestAnimationFrame(f); }; requestAnimationFrame(f);");
  await sleep(1000);
  const frames = await exec<number>("return window.__raf");
  check("hidden bar keeps rendering (requestAnimationFrame)", frames >= 10, `${frames} frames in 1 s`);
  check("set_pill_ghost(false)", "ok" in (await invoke("set_pill_ghost", { ghost: false })));
  await invoke("set_pill_mode", { pill: false, width: 0, height: 0 });
  await sleep(800);
  const after = await wd<Rect>("GET", S("/window/rect"));
  check("window size restored", Math.abs(after.width - before.width) < 40 && Math.abs(after.height - before.height) < 40, `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);

  // Presenting without gestures: the bar's "Next slide" button sends a real keystroke (Linux has no
  // frontmost app to ask, so the key goes straight to the focused window, like send_key above).
  const present = await find("[data-testid=present]", 5000);
  if (present) {
    await wd("POST", S(`/element/${present}/click`), {});
    const nextBtn = await find("[data-testid=pill-next]");
    check("presenting bar has the slide buttons", !!nextBtn && !!(await find("[data-testid=pill-prev]", 1000)));
    if (nextBtn) {
      await exec("window.__keys = []");
      await wd("POST", S(`/element/${nextBtn}/click`), {});
      await sleep(800);
      const k = await exec<string[]>("return window.__keys");
      check("the bar's Next slide button sends a real key (ArrowRight)", k.includes("ArrowRight"), `keys=${JSON.stringify(k)}`);
    }
    const expand = await find("[data-testid=pill-expand]", 2000);
    if (expand) await wd("POST", S(`/element/${expand}/click`), {});
    await sleep(800);
  } else {
    check("Present button (camera error screen has none)", true, "skipped: no Present button");
  }
  // UI renders with the strict CSP (scripts, styles, worker) and the camera state is handled.
  const status = await find("[data-testid=status], [data-testid=camera-error], .loading-chip", 30000);
  check("camera state shown (live or a helpful error)", !!status);
  // Without a camera (Xvfb) the message must say so, not "not allowed" or "model could not be
  // loaded" (WebKitGTK rejects with an OverconstrainedError that is no DOMException). With a camera
  // but software rendering it is the GPU message.
  const camError = await exec<string | null>("const e = document.querySelector('[data-testid=camera-error]'); return e ? e.getAttribute('data-error') : null");
  if (camError !== null) check("camera error is the right one (no camera found, or no GPU)", camError === "not-found" || camError === "gpu", `data-error=${camError}`);
  check("delete-data UI reachable", !!(await find("[data-testid=open-preferences]")));
  check("set_pill_ghost outside the bar is ignored", "ok" in (await invoke("set_pill_ghost", { ghost: true })));

  // Last: Quit ends the app (its answer never arrives, the process is gone).
  await exec("window.__TAURI_INTERNALS__.invoke('quit_app'); return true").catch(() => undefined);
  let code: string | null = null;
  for (let t = 0; t < 10_000 && code === null; t += 250) {
    await sleep(250);
    code = existsSync(exitFile) ? readFileSync(exitFile, "utf8").trim() : null;
  }
  check("quit_app ends the app with exit code 0", code === "0", `exit code ${code ?? "none (still running?)"}`);
} catch (err) {
  check("smoke run", false, String(err));
} finally {
  await wd("DELETE", S("")).catch(() => undefined);
  rmSync(app, { force: true });
  rmSync(exitFile, { force: true });
}

// Camera access on Linux, with WebKitGTK's test camera (debug builds, MAGIC_HAND_MOCK_CAMERA=1):
// the webview must enable capture and the app must grant the request (WebKitGTK denies requests
// nobody answers). A second, short session of the same binary.
const mockApp = join(tmpdir(), `magic-hand-smoke-mock-${process.pid}.sh`);
writeFileSync(mockApp, `#!/bin/sh\nMAGIC_HAND_MOCK_CAMERA=1 exec "${resolve(binary)}" "$@"\n`, { mode: 0o755 });
let mockSid = "";
try {
  mockSid = (await wd<{ sessionId: string }>("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: mockApp } } } })).sessionId;
  await sleep(3000);
  const got = await wd<string>("POST", `/session/${mockSid}/execute/async`, {
    script: `const done = arguments[arguments.length - 1];
      navigator.mediaDevices.getUserMedia({ video: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); done("ok"); }, (e) => done(e.name + ": " + e.message));`,
    args: [],
  });
  check("camera access granted on Linux (WebKitGTK test camera)", got === "ok", got);
  // The app gets past the camera: no camera error. In Xvfb the model then fails for lack of a GPU
  // ("gpu", or "model": WebKitGTK hides the renderer name, so the software check cannot see it).
  const deadline = Date.now() + 30000;
  let state: string | null = null;
  while (Date.now() < deadline && state === null) {
    state = await wd<string | null>("POST", `/session/${mockSid}/execute/sync`, {
      script: "const e = document.querySelector('[data-testid=camera-error]'); if (e) return e.getAttribute('data-error'); return document.querySelector('[data-testid=status]') ? 'live' : null;",
      args: [],
    });
    if (state === null) await sleep(500);
  }
  check("with a camera the app gets past it (no camera error)", state !== null && !["denied", "not-found", "busy", "unknown"].includes(state), `state=${state}`);
} catch (err) {
  check("mock camera session", false, String(err));
} finally {
  if (mockSid) await wd("DELETE", `/session/${mockSid}`).catch(() => undefined);
  rmSync(mockApp, { force: true });
}

const failed = results.filter((r) => !r[1]);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
