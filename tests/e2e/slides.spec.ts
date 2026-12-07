// Presenting without gestures (M4): previous / next slide from the bar and from the tray menu.
import { expect, test } from "./fixtures.ts";
import { open, sentKeys, trayAction, updateSettings, waitLive } from "./helpers.ts";

const sentMappings = (page: import("@playwright/test").Page) =>
  page.evaluate(() => (window as unknown as { __sentKeyMappings: string[] }).__sentKeyMappings.slice());

test.describe("slide buttons", () => {
  test.beforeEach(async ({ page }) => {
    await open(page);
    await waitLive(page);
    await page.getByTestId("present").click();
    await expect(page.getByTestId("pill")).toBeVisible();
  });

  test("send the same keys as a swipe, before calibration and while paused", async ({ page }) => {
    const pill = page.getByTestId("pill");
    await expect(pill).toContainText("Hold your hand still"); // no hand armed yet
    await page.getByTestId("pill-next").click();
    await expect.poll(() => sentKeys(page)).toEqual(["next"]);
    await expect(page.getByTestId("pill-status")).toHaveText("Next slide");

    await page.getByTestId("pill-pause").click();
    await expect(pill).toContainText("Paused");
    await page.getByTestId("pill-prev").click();
    await expect.poll(() => sentKeys(page)).toEqual(["next", "prev"]);

    // "Keys sent" in the preferences applies to the buttons too.
    await updateSettings(page, { keyMapping: "page" });
    await page.getByTestId("pill-next").click();
    await expect.poll(() => sentMappings(page)).toEqual(["arrows", "arrows", "page"]);
    await expect(page.getByTestId("pill-next")).toHaveAttribute("title", /Page Down/);
  });

  test("are labelled, reachable with the keyboard and show the focus", async ({ page }) => {
    const prev = page.getByTestId("pill-prev");
    const next = page.getByTestId("pill-next");
    await expect(prev).toHaveAttribute("aria-label", "Previous slide");
    await expect(next).toHaveAttribute("aria-label", "Next slide");
    await expect(page.getByRole("group", { name: "Change slides" })).toBeVisible();

    // Reach it with Tab, as a keyboard user would (the first focusable element of the bar).
    for (let i = 0; i < 12 && !(await prev.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(prev).toBeFocused();
    await expect(prev).toHaveCSS("outline-style", "solid"); // visible focus ring
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
    await page.keyboard.press("Space");
    await expect.poll(() => sentKeys(page)).toEqual(["prev", "next"]);
  });
});

test("the tray menu changes slides too, also outside the bar", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await trayAction(page, "next");
  await trayAction(page, "prev");
  await expect.poll(() => sentKeys(page)).toEqual(["next", "prev"]);
});

test.describe("in German", () => {
  test.use({ locale: "de-CH" });

  test("the slide buttons are named Vorherige / Nächste Folie", async ({ page }) => {
    await open(page);
    await waitLive(page);
    await page.getByTestId("present").click();
    await expect(page.getByTestId("pill-prev")).toHaveAttribute("aria-label", "Vorherige Folie");
    await expect(page.getByTestId("pill-next")).toHaveAttribute("aria-label", "Nächste Folie");
    await page.getByTestId("pill-next").click();
    await expect(page.getByTestId("pill-status")).toHaveText("Nächste Folie");
  });
});

test.describe("bar layout with the slide buttons", () => {
  for (const camera of ["off", "small", "large"] as const) {
    test(`every button fits and leaves the status text room (camera ${camera})`, async ({ page }) => {
      await open(page);
      await waitLive(page);
      await updateSettings(page, { pill: { camera } });
      // The window size the native shell gives the bar (pillSize, 4:3 camera).
      const size = { off: { width: 454, height: 64 }, small: { width: 538, height: 64 }, large: { width: 450, height: 406 } }[camera];
      await page.getByTestId("present").click();
      await page.setViewportSize(size);
      await expect(page.getByTestId("pill")).toBeVisible();
      const boxes = await page.evaluate(() => {
        const r = (el: Element) => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
        return {
          buttons: [...document.querySelectorAll(".pill button")].map((b) => ({ id: (b as HTMLElement).dataset.testid, ...r(b) })),
          text: r(document.querySelector(".pill-text")!),
          // The browser preview shows a "Preview" chip the installed app does not have.
          preview: document.querySelector(".pill-preview") ? r(document.querySelector(".pill-preview")!).w + 10 : 0,
        };
      });
      expect(boxes.buttons.map((b) => b.id)).toEqual(["pill-prev", "pill-next", "pill-pause", "pill-hide", "pill-expand", "pill-quit"]);
      for (const b of boxes.buttons) {
        expect(b.x, b.id).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w, b.id).toBeLessThanOrEqual(size.width);
        expect(b.x, `${b.id} overlaps the status text`).toBeGreaterThanOrEqual(boxes.text.x + boxes.text.w);
      }
      // About as much room for the status as before the slide buttons (~160 px in the installed app).
      expect(boxes.text.w + boxes.preview).toBeGreaterThanOrEqual(150);
    });
  }
});
