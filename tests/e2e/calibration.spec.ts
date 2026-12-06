// Calibration made clearer (M3 evaluation): why each step, a clear "now active", and swiping too early.
import { TraceBuilder } from "../support/traces.ts";
import { expect, test } from "./fixtures.ts";
import { open, play, sentKeys, waitLive } from "./helpers.ts";

test.describe("swiping before gestures are active", () => {
  test.beforeEach(async ({ page }) => {
    await open(page);
    await waitLive(page);
  });

  test("main window: says how to activate them instead of doing nothing", async ({ page }) => {
    const playing = play(page, new TraceBuilder().move(-160, 0, 0.25).hold(0.8));
    await expect(page.getByTestId("toast")).toContainText("Gestures are not active yet: hold one hand still");
    await expect(page.getByTestId("reason")).toContainText("Hold still first");
    await playing;
    expect(await sentKeys(page)).toEqual([]);
  });

  test("presenting bar: the same advice in the status line", async ({ page }) => {
    await page.getByTestId("present").click();
    await play(page, new TraceBuilder().move(-160, 0, 0.25).hold(0.3));
    await expect(page.getByTestId("pill-status")).toHaveText("Not active yet: hold your hand still for 1 s first");
    expect(await sentKeys(page)).toEqual([]);
  });

  test("once armed, the same swipe changes the slide and is not explained", async ({ page }) => {
    await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
    expect(await sentKeys(page)).toEqual(["next"]);
    await expect(page.getByTestId("toast")).toHaveCount(0);
  });
});
