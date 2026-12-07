// A recognised swipe always shows its arrow, also when the key cannot be sent because Magic Hand
// itself is in front (found after calibration: no arrows until "Present" and back).
import { TraceBuilder } from "../support/traces.ts";
import { expect, test } from "./fixtures.ts";
import { open, play, sentKeys, updateSettings, waitLive } from "./helpers.ts";

const ownWindowFocused = (page: import("@playwright/test").Page, on: boolean) =>
  page.evaluate((v) => ((window as unknown as { __ownWindowFocused: boolean }).__ownWindowFocused = v), on);

test.beforeEach(async ({ page }) => {
  await open(page);
  await waitLive(page);
});

test("Magic Hand in front: the arrow still shows and says the key was not sent and why", async ({ page }) => {
  await ownWindowFocused(page, true); // as in the installed app right after calibrating
  // The focus hint appears at most 3 times; once used up, the arrow is the only feedback left.
  await updateSettings(page, { hints: { "hint.focus.shown": 3 } });
  await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
  const flash = page.getByTestId("arrow-flash");
  await expect(flash).toHaveAttribute("data-kind", "key_focus");
  await expect(flash).toContainText("Next slide recognised, not sent");
  await expect(flash).toContainText("Magic Hand is in front. Click into your presentation or on “Present”.");
  expect(await sentKeys(page)).toEqual([]);

  // The presentation in front: the key is sent and the usual arrow shows.
  await ownWindowFocused(page, false);
  await play(page, new TraceBuilder().hold(1.2).move(-160, 0, 0.25).hold(0.3));
  await expect(flash).toHaveAttribute("data-kind", "next");
  await expect(flash).toContainText("Next slide");
  expect(await sentKeys(page)).toEqual(["next"]);
});

test.describe("in German", () => {
  test.use({ locale: "de-CH" });

  test("Pfeil auch ohne gesendete Taste", async ({ page }) => {
    await ownWindowFocused(page, true);
    await play(page, new TraceBuilder().calibrated().move(160, 0, 0.25).hold(0.3));
    const flash = page.getByTestId("arrow-flash");
    await expect(flash).toContainText("Vorherige Folie erkannt, nicht gesendet");
    await expect(flash).toContainText("Magic Hand ist im Vordergrund");
  });
});
