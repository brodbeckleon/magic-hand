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

const stepShown = (page: import("@playwright/test").Page, heading: string) =>
  expect(page.locator(".wizard .step-title")).toHaveText(heading);
const about = (page: import("@playwright/test").Page) => page.getByTestId("step-about");

test.describe("calibration wizard explains each step", () => {
  test.beforeEach(async ({ page }) => {
    await open(page);
    await waitLive(page);
    await page.getByTestId("open-calibrate").click();
  });

  test("why each step is needed and what comes next, in the order of this flow", async ({ page }) => {
    await stepShown(page, "Are you in the picture?");
    await expect(about(page)).toContainText("Why: Magic Hand only recognises what it sees clearly");
    await expect(about(page)).toContainText("Next: You set the area where you present.");
    await page.getByTestId("wizard-next").click();

    await stepShown(page, "Your presenting area");
    await expect(about(page)).toContainText("so people in the audience cannot change slides");
    await expect(about(page)).toContainText("Next: You activate gestures by holding one hand still.");
    await play(page, new TraceBuilder().hold(3.4));
    await page.getByTestId("zone-confirm").click();

    // Arming: off until the hold is done, a swipe is told to hold still, then a clear confirmation.
    await stepShown(page, "Hold your hand still");
    await expect(about(page)).toContainText("Before that, no gesture changes a slide.");
    await expect(about(page)).toContainText("Next: A few practice swipes; no slide changes.");
    await expect(page.getByTestId("arm-off")).toContainText("Gestures are off until you hold one hand still.");
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
    await play(page, new TraceBuilder().move(-160, 0, 0.25).hold(0.3));
    await expect(page.getByTestId("arm-early")).toContainText("hold still first");
    const holding = play(page, new TraceBuilder().hold(1.4));
    await expect(page.getByTestId("arm-done")).toContainText("Gestures are active now");
    await expect(page.getByTestId("arm-done")).toHaveAttribute("role", "status");
    await expect(page.getByTestId("arm-early")).toHaveCount(0);
    await holding;
    expect(await sentKeys(page)).toEqual([]);

    // It moves on by itself after the confirmation could be read.
    await stepShown(page, "Practice round");
    await expect(about(page)).toContainText("Next: You see the values tuned to you.");
    await page.getByTestId("wizard-next").click();
    await stepShown(page, "Tuned to you");
    await expect(about(page)).toContainText("Next: The wizard closes and you are back in the main view.");
  });
});

test.describe("first-run wizard explains each step", () => {
  test.use({ locale: "de-CH" });

  test("auf Deutsch, mit dem Schluss der Ersteinrichtung", async ({ page }) => {
    await open(page, "/", "&firstRun=1");
    const wizard = page.getByTestId("wizard-firstRun");
    await expect(wizard).toBeVisible({ timeout: 30_000 });
    await expect(about(page)).toContainText("Warum: Dauert etwa eine Minute");
    await expect(about(page)).toContainText("Danach: Du wählst die Wischrichtung.");
    await page.getByTestId("wizard-next").click();
    await expect(about(page)).toContainText("Danach: Du legst den Bereich fest, in dem du präsentierst.");
    await page.getByTestId("wizard-next").click();
    await play(page, new TraceBuilder().hold(3.4));
    await page.getByTestId("zone-confirm").click();
    await expect(about(page)).toContainText("Danach: Du kannst mit dem Präsentieren beginnen.");
    await play(page, new TraceBuilder().hold(1.4));
    await expect(page.getByTestId("arm-done")).toContainText("Gesten sind jetzt aktiv");
    await expect(about(page)).toContainText("Danach: «Präsentieren» macht Magic Hand zur kleinen Leiste", { timeout: 10_000 });
  });
});
