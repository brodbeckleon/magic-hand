import { bX, swipeHand, TwoPeople } from "../support/multi.ts";
import { TraceBuilder } from "../support/traces.ts";
import { expect, test } from "./fixtures.ts";
import { open, play, playFrames, updateSettings, waitLive } from "./helpers.ts";

/** Magic Hand itself receives keystrokes (as the operating system would report it). */
const inFront = (page: import("@playwright/test").Page) =>
  page.evaluate(() => ((window as unknown as { __frontmostApp: object }).__frontmostApp = { name: "Magic Hand", id: "ch.zhaw.magichand" }));

test.describe("hints", () => {
  test.beforeEach(async ({ page }) => {
    await open(page);
    await waitLive(page);
  });

  test("a swipe while Magic Hand is in front explains where keys go; 'Got it' stops it for good", async ({ page }) => {
    await inFront(page);
    await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
    await expect(page.getByTestId("hint-focus")).toContainText("Click into your presentation");
    await page.getByTestId("hint-ok").click();
    await expect(page.getByTestId("hint-focus")).toHaveCount(0);
    await page.reload();
    await waitLive(page);
    await inFront(page);
    await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
    await page.waitForTimeout(500);
    await expect(page.getByTestId("hint-focus")).toHaveCount(0);
  });

  test("several people in view: explains how to take over", async ({ page }) => {
    await updateSettings(page, { maxPeople: 4 }); // several presenters (the default is only me)
    await playFrames(page, new TwoPeople().run(0.6, () => ({ b: swipeHand(bX, 300) })).frames);
    await expect(page.getByTestId("hint-takeover")).toContainText("hold up an open palm");
  });

  test("no hints in the developer view (events are listed instead)", async ({ page }) => {
    await page.keyboard.press("Control+Shift+D");
    await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
    await page.waitForTimeout(300);
    await expect(page.locator("[data-testid^='hint-']").filter({ hasNot: page.getByTestId("hint-ok") })).toHaveCount(0);
  });
});
