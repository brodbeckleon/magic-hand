// Presenting without gestures (M4): the keyboard and a clicker always work (they go straight to the
// presentation), and the tray menu has previous / next slide. The bar has no slide buttons (0.3.6).
import { expect, test } from "./fixtures.ts";
import { open, sentKeys, trayAction, updateSettings, waitLive } from "./helpers.ts";

test("the bar has no slide buttons; the help says the keyboard and a clicker always work", async ({ page }) => {
  // On macOS a click on the bar took the focus from the presentation instead of changing the slide.
  await open(page);
  await waitLive(page);
  await page.getByTestId("present").click();
  await expect(page.getByTestId("pill")).toBeVisible();
  await expect(page.locator(".pill button")).toHaveCount(4); // pause, hide, open, quit
  await expect(page.getByTestId("pill-next")).toHaveCount(0);
  await page.getByTestId("pill-pause").click();
  await expect(page.getByTestId("pill-status")).toHaveText("Gestures off. Your arrow keys and clicker still work.");

  await page.getByTestId("pill-expand").click();
  await page.getByTestId("open-help").click();
  await expect(page.getByTestId("help-tip-keys")).toContainText("The arrow keys on your keyboard and a presenter clicker always work");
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

  test("Hilfe: Pfeiltasten und Klicker gehen immer", async ({ page }) => {
    await open(page);
    await waitLive(page);
    await page.getByTestId("open-help").click();
    await expect(page.getByTestId("help-tip-keys")).toContainText("Die Pfeiltasten deiner Tastatur und ein Präsentations-Klicker funktionieren immer");
  });
});

test.describe("bar layout", () => {
  for (const camera of ["off", "small", "large"] as const) {
    test(`every button fits and leaves the status text room (camera ${camera})`, async ({ page }) => {
      await open(page);
      await waitLive(page);
      await updateSettings(page, { pill: { camera } });
      // The window size the native shell gives the bar (pillSize, 4:3 camera).
      const size = { off: { width: 374, height: 64 }, small: { width: 458, height: 64 }, large: { width: 450, height: 406 } }[camera];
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
      expect(boxes.buttons.map((b) => b.id)).toEqual(["pill-pause", "pill-hide", "pill-expand", "pill-quit"]);
      for (const b of boxes.buttons) {
        expect(b.x, b.id).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w, b.id).toBeLessThanOrEqual(size.width);
        expect(b.x, `${b.id} overlaps the status text`).toBeGreaterThanOrEqual(boxes.text.x + boxes.text.w);
      }
      // About as much room for the status as with the slide buttons (~160 px in the installed app).
      expect(boxes.text.w + boxes.preview).toBeGreaterThanOrEqual(150);
    });
  }
});
