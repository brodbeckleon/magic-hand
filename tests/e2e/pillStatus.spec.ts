// The presenting bar's state at a glance (M3 evaluation: the status was too easy to miss).
import { TraceBuilder } from "../support/traces.ts";
import { expect, test } from "./fixtures.ts";
import { open, play, waitLive } from "./helpers.ts";

test.beforeEach(async ({ page }) => {
  await open(page);
  await waitLive(page);
  await page.getByTestId("present").click();
  await expect(page.getByTestId("pill")).toBeVisible();
});

test("symbol and label show not armed, hand seen, active and paused", async ({ page }) => {
  const badge = page.getByTestId("pill-badge");
  const label = page.getByTestId("pill-state");
  const status = page.getByTestId("pill-status");

  await expect(badge).toHaveAttribute("data-state", "calibrating");
  await expect(label).toHaveText("Hold your hand still");
  await expect(status).toHaveText("Gestures are not active yet");
  await expect(badge.locator("svg.badge-icon")).toHaveCount(1); // an icon, not only a colour

  // Arm with a still hand: active, and the symbol turns into a hand while it is seen.
  await play(page, new TraceBuilder().calibrated().hold(0.3));
  await expect(badge).toHaveAttribute("data-state", "active");
  await expect(badge).toHaveAttribute("data-seen", "true");
  await expect(label).toHaveText("Ready");
  await expect(status).toHaveText("Hand seen");
  await expect(badge.locator(".when-hand")).toBeVisible();
  await play(page, new TraceBuilder().hold(0.1).gap(1.8));
  await expect(badge).toHaveAttribute("data-seen", "false");
  await expect(badge.locator(".when-no-hand")).toBeVisible();

  await page.getByTestId("pill-pause").click();
  await expect(badge).toHaveAttribute("data-state", "paused");
  await expect(label).toHaveText("Paused");
  await expect(status).toHaveText("Gestures off. Your arrow keys and clicker still work.");
  // Live regions stay for screen readers.
  await expect(status).toHaveAttribute("aria-live", "polite");
  await expect(label).toHaveAttribute("aria-live", "polite");
});

test("keys going to another app: a warning that says what to do", async ({ page }) => {
  await page.evaluate(() => ((window as unknown as { __frontmostApp: object }).__frontmostApp = { name: "Slack", id: "com.tinyspeck.slackmacgap" }));
  const warning = page.getByTestId("pill-focus-warning");
  await expect(warning).toContainText("Keys go to: Slack", { timeout: 5000 });
  await expect(warning).toContainText("Click into your presentation");
  await expect(warning).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("pill")).toHaveAttribute("data-state", "warning");
  await expect(page.getByTestId("pill-badge")).toHaveAttribute("data-state", "warning");
  await expect(page.getByTestId("pill")).toHaveCSS("box-shadow", /rgb\(255, 181, 71\)/); // amber frame

  // Back in the presentation: the warning goes, the normal state comes back.
  await page.evaluate(() => ((window as unknown as { __frontmostApp: object }).__frontmostApp = { name: "Keynote", id: "com.apple.iWork.Keynote" }));
  await expect(warning).toHaveCount(0, { timeout: 5000 });
  await expect(page.getByTestId("pill-badge")).toHaveAttribute("data-state", "calibrating");
});
