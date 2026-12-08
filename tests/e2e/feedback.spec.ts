// A recognised swipe always shows its arrow, also when the key cannot be sent because Magic Hand
// itself is in front (found after calibration: no arrows until "Present" and back).
import { TraceBuilder } from "../support/traces.ts";
import { expect, test } from "./fixtures.ts";
import { open, play, sentKeys, updateSettings, waitLive } from "./helpers.ts";

type Page = import("@playwright/test").Page;
type App = { name: string; id: string };
const MAGIC_HAND: App = { name: "Magic Hand", id: "ch.zhaw.magichand" };
const POWERPOINT: App = { name: "Microsoft PowerPoint", id: "com.microsoft.Powerpoint" };

/** The app the operating system says receives keystrokes (null: unknown). */
const frontApp = (page: Page, app: App | null) =>
  page.evaluate((a) => ((window as unknown as { __frontmostApp: App | null }).__frontmostApp = a), app);

test.beforeEach(async ({ page }) => {
  await open(page);
  await waitLive(page);
});

test("Magic Hand in front: the arrow still shows and says the key was not sent and why", async ({ page }) => {
  await frontApp(page, MAGIC_HAND); // as in the installed app right after calibrating
  // The focus hint appears at most 3 times; once used up, the arrow is the only feedback left.
  await updateSettings(page, { hints: { "hint.focus.shown": 3 } });
  await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
  const flash = page.getByTestId("arrow-flash");
  await expect(flash).toHaveAttribute("data-kind", "key_focus");
  await expect(flash).toContainText("Next slide recognised, not sent");
  await expect(flash).toContainText("Magic Hand is in front. Click into your presentation or on “Present”.");
  expect(await sentKeys(page)).toEqual([]);

  // The presentation in front: the key is sent and the usual arrow shows.
  await frontApp(page, POWERPOINT);
  await play(page, new TraceBuilder().hold(1.2).move(-160, 0, 0.25).hold(0.3));
  await expect(flash).toHaveAttribute("data-kind", "next");
  await expect(flash).toContainText("Next slide");
  expect(await sentKeys(page)).toEqual(["next"]);
});

test("the presentation in front: sent, even if the webview still believes it has the focus", async ({ page }) => {
  // The reported bug (macOS and Windows): after a click into PowerPoint, document.hasFocus() stayed
  // true, so every swipe said "click into your presentation" while the keyboard worked.
  await page.evaluate(() => (document.hasFocus = () => true));
  await frontApp(page, POWERPOINT);
  await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
  await expect(page.getByTestId("arrow-flash")).toHaveAttribute("data-kind", "next");
  expect(await sentKeys(page)).toEqual(["next"]);
});

test.describe("presenting", () => {
  test.beforeEach(async ({ page }) => {
    await page.getByTestId("present").click();
    await expect(page.getByTestId("pill")).toBeVisible();
  });

  test("Magic Hand in front (the bar was clicked): the focus goes back, then the key is sent", async ({ page }) => {
    await frontApp(page, MAGIC_HAND);
    await page.evaluate((a) => ((window as unknown as { __appBehind: App }).__appBehind = a), POWERPOINT);
    await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
    await expect(page.getByTestId("pill-status")).toContainText("Next slide");
    expect(await sentKeys(page)).toEqual(["next"]);
  });

  test("the focus does not come back: not sent, and the bar says so", async ({ page }) => {
    await frontApp(page, MAGIC_HAND); // and nothing behind it takes the focus
    await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
    await expect(page.getByTestId("pill")).toHaveAttribute("data-flash", "key_focus");
    await expect(page.getByTestId("pill-status")).toHaveText("Not sent: click into your presentation");
    expect(await sentKeys(page)).toEqual([]);
  });
});

test.describe("in German", () => {
  test.use({ locale: "de-CH" });

  test("Pfeil auch ohne gesendete Taste", async ({ page }) => {
    await frontApp(page, MAGIC_HAND);
    await play(page, new TraceBuilder().calibrated().move(160, 0, 0.25).hold(0.3));
    const flash = page.getByTestId("arrow-flash");
    await expect(flash).toContainText("Vorherige Folie erkannt, nicht gesendet");
    await expect(flash).toContainText("Magic Hand ist im Vordergrund");
  });
});
