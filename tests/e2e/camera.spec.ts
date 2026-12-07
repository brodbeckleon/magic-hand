import { expect, test } from "./fixtures.ts";
import { handObs } from "../support/landmarks.ts";
import { armsPose } from "../support/poses.ts";
import { open, unlockDev, updateSettings, waitLive } from "./helpers.ts";

test("shows the mirrored camera preview without any external request", async ({ page, externalRequests }) => {
  await open(page);
  const video = page.locator("video.camera");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 }).toBeGreaterThan(0);
  await expect(video).toHaveCSS("transform", "matrix(-1, 0, 0, 1, 0, 0)");
  expect(externalRequests).toEqual([]);
});

test("hand tracking runs in the vision worker where the engine allows it", async ({ page }, testInfo) => {
  await open(page);
  await waitLive(page);
  const state = await page.evaluate(() => {
    const s = (window as unknown as { __magicHand: { engine: { getState(): { worker: boolean; delegate: string } } } }).__magicHand.engine.getState();
    return { worker: s.worker, delegate: s.delegate };
  });
  // WebKit without WebGL in workers (Safari < 17) runs the same analysis on the main thread.
  expect(state).toEqual({ worker: testInfo.project.name !== "webkit", delegate: "CPU" });
});

test("refuses to run hand tracking without a hardware GPU (no CPU fallback)", async ({ page }, testInfo) => {
  // WebKit always names its renderer "Apple GPU" (every Mac has one); only Chromium (WebView2 on
  // Windows) reveals software WebGL, which headless Chromium has.
  test.skip(testInfo.project.name === "webkit", "WebKit masks the WebGL renderer");
  testInfo.annotations.push({ type: "vision-errors-expected" });
  await page.goto("/"); // no ?delegate=CPU: the app's real choice
  const error = page.getByTestId("camera-error");
  await expect(error).toBeVisible({ timeout: 30_000 });
  await expect(error.getByRole("heading")).toHaveText(/graphics card/);
  expect(await page.evaluate(() => (window as unknown as { __magicHand: { engine: { getState(): { delegate: string | null } } } }).__magicHand.engine.getState().delegate)).toBeNull();
});

test("the pose model loads next to the hand model (zone step)", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await page.getByTestId("open-calibrate").click(); // framing step runs the pose model on every frame
  await expect.poll(() => page.evaluate(() => (window as unknown as { __magicHand: { workerStats(): { poseMs: number } | null } }).__magicHand.workerStats()?.poseMs ?? 0), { timeout: 20_000 }).toBeGreaterThan(0);
});

test("shows the analysed frames while a hand is tracked, the live video otherwise", async ({ page }) => {
  await open(page);
  await waitLive(page);
  const canvas = page.getByTestId("synced-camera");
  await expect(canvas).toHaveCSS("transform", "matrix(-1, 0, 0, 1, 0, 0)"); // mirrored like the video
  /** Whether the canvas shows a picture (cleared = transparent, the live video shows through). */
  const painted = () =>
    canvas.evaluate((c: HTMLCanvasElement) => {
      if (!c.width || !c.height) return false;
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < d.length; i += 4 * 101) if (d[i]) return true;
      return false;
    });
  const scene = (frames: unknown[] | null) => page.evaluate((f) => (window as never as SceneHooks).__magicHand.scene(f as never), frames);
  const mode = () => page.evaluate(() => (window as never as SceneHooks).__magicHand.benchStats().mode);
  const stats = () => page.evaluate(() => (window as never as SceneHooks).__magicHand.workerStats()!);

  // Nobody in front of the fake camera: fewer frames analysed, the live video shows.
  await expect.poll(mode, { timeout: 20_000 }).not.toBe("active");
  expect(await painted()).toBe(false);

  // A hand in view: every frame is analysed and shown with its skeleton.
  await scene([{ hands: [handObs({ cx: 320, cy: 240, scale: 40 })], poses: [] }]);
  await expect.poll(painted, { timeout: 20_000 }).toBe(true);
  const sizes = await page.evaluate(() => {
    const v = document.querySelector<HTMLVideoElement>("video.camera")!;
    const c = document.querySelector<HTMLCanvasElement>("[data-testid=synced-camera]")!;
    return { video: [v.videoWidth, v.videoHeight], canvas: [c.width, c.height], css: [getComputedStyle(v).width, getComputedStyle(c).width] };
  });
  expect(sizes.canvas).toEqual(sizes.video);
  expect(sizes.css[1]).not.toBe("2px");
  // The live video under it is shrunk, yet its frame callbacks keep coming (they alone count as
  // camera frames; watchdog ticks do not). The rate depends on the load, not on the size: in WebKit
  // here the stand-in camera and the models share the main thread (3-16 fps, the same at full size).
  await expect(page.locator("video.camera")).toHaveCSS("width", "2px");
  const before = await stats();
  await page.waitForTimeout(1500);
  expect((await stats()).cameraFrames).toBeGreaterThan(before.cameraFrames);

  // The developer switch brings back the live video.
  await updateSettings(page, { dev: { syncedVideo: false } });
  await expect.poll(painted).toBe(false);
  await expect(page.locator("video.camera")).not.toHaveCSS("width", "2px");
  await updateSettings(page, { dev: { syncedVideo: true } });
  await expect.poll(painted).toBe(true);

  // The hand is gone: back to the live video once the full rate ends (1.5 s).
  await scene(null);
  await expect.poll(painted, { timeout: 10_000 }).toBe(false);
});

type SceneHooks = {
  __magicHand: { scene(f: unknown[] | null): void; benchStats(): { mode: string }; workerStats(): { cameraFrames: number } | null };
};

test("looks for one hand with one person and one hand up, for two once a second hand is raised", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await unlockDev(page);
  // Off by default (a fast hand is lost far more often); switched on to test it.
  await updateSettings(page, { dev: { oneHand: true } });
  const scene = (frames: unknown[] | null) => page.evaluate((f) => (window as never as OneHandHooks).__magicHand.scene(f as never), frames);
  /** Whether the newest result came from the hand model that looks for one hand. */
  const oneHand = () => page.evaluate(() => (window as never as OneHandHooks).__magicHand.workerStats()?.oneHand ?? false);
  const hand = handObs({ cx: 320, cy: 300, scale: 40 });

  // One person, arms down, one hand found: after the person is confirmed and 2 s without a reason
  // for a second hand, the one-hand model runs.
  await scene([{ hands: [hand], poses: [armsPose("down", "down")] }]);
  await expect.poll(oneHand, { timeout: 20_000 }).toBe(true);
  await expect(page.getByTestId("dev-hand-search")).toHaveText("looks for 1 hand");

  // The other arm comes up with no hand found at it: both hands are looked for at once.
  await scene([{ hands: [hand], poses: [armsPose("up", "down")] }]);
  await expect.poll(oneHand, { timeout: 5_000 }).toBe(false);
  await expect(page.getByTestId("dev-hand-search")).toHaveText("looks for 2 hands");

  // Arm down again: back to one hand after the hold.
  await scene([{ hands: [hand], poses: [armsPose("down", "down")] }]);
  await expect.poll(oneHand, { timeout: 10_000 }).toBe(true);

  // Developer switch off: always the usual model.
  await updateSettings(page, { dev: { oneHand: false } });
  await expect.poll(oneHand, { timeout: 5_000 }).toBe(false);
});

type OneHandHooks = { __magicHand: { scene(f: unknown[] | null): void; workerStats(): { oneHand: boolean } | null } };
