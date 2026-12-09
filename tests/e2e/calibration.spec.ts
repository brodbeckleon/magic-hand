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
    await expect(about(page)).toContainText("Next: A few practice swipes for “next slide”; no slide changes.");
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
    await stepShown(page, "Practice: next slide");
    await expect(about(page)).toContainText("One direction at a time, so bringing your hand back never counts as a swipe.");
    await expect(about(page)).toContainText("Next: The same for “previous slide”.");
    await page.getByTestId("wizard-next").click();
    await stepShown(page, "Practice: previous slide");
    await expect(about(page)).toContainText("Next: About 20 seconds of talking as when presenting; no slide changes.");
    await page.getByTestId("wizard-next").click();
    await stepShown(page, "Talk as when presenting");
    await expect(page.getByTestId("talk-needs-practice")).toContainText("Go back and practise first");
    await expect(page.getByTestId("talk")).toHaveCount(0);
    await expect(about(page)).toContainText("Why: Talking with your hands must not change slides.");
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

/** Opens the calibration and goes to the first practice step ("next slide"). */
async function toPractice(page: import("@playwright/test").Page) {
  await open(page);
  await waitLive(page);
  await page.getByTestId("open-calibrate").click();
  await page.getByTestId("wizard-next").click(); // framing
  await stepShown(page, "Your presenting area");
  await play(page, new TraceBuilder().hold(3.4));
  await page.getByTestId("zone-confirm").click();
  // The arming step resets the calibration when it appears: hold only once it is there.
  await stepShown(page, "Hold your hand still");
  await play(page, new TraceBuilder().hold(1.4));
  await stepShown(page, "Practice: next slide");
}
const filled = (page: import("@playwright/test").Page) => page.locator("[data-testid=practice-slot][data-on='true']");
/** Three swipes in one direction, each brought back (the way back does not count). */
const three = (dir: -1 | 1, dx: number, dy: number, s: number) => {
  const b = new TraceBuilder().hold(0.3);
  for (let i = 0; i < 3; i++) b.move(dir * dx, dy, s).hold(0.5).move(-dir * dx, -dy, s).hold(0.5);
  return b;
};
type Hooks = { __magicHand: { settings: { getState(): { swipe: Record<string, number> } } } };
const swipeSettings = (page: import("@playwright/test").Page) => page.evaluate(() => (window as never as Hooks).__magicHand.settings.getState().swipe);

test.describe("practice swipes, one direction per step", () => {
  /** A brisk swipe to the left (next slide) and the hand brought back just as briskly. */
  const swipeAndBack = () => new TraceBuilder().hold(0.3).move(-220, 6, 0.28).hold(0.5).move(220, -6, 0.28).hold(0.5);

  test("the way back is not counted; a wrong swipe can be deleted and done again; the countdown waits for it", async ({ page }) => {
    await toPractice(page);
    await expect(page.getByTestId("practice")).toHaveAttribute("data-direction", "left");
    await play(page, swipeAndBack());
    await expect(filled(page)).toHaveCount(1); // not 2: the way back went the other direction
    await expect(filled(page).first()).toContainText("hand lengths");

    // Delete it (keyboard-reachable, labelled) and do it again.
    const del = page.getByRole("button", { name: "Delete swipe 1" });
    await del.focus();
    await page.keyboard.press("Enter");
    await expect(filled(page)).toHaveCount(0);

    await play(page, swipeAndBack().move(-220, 6, 0.28).hold(0.5).move(220, -6, 0.28).hold(0.5).move(-220, 6, 0.28).hold(0.3));
    await expect(filled(page)).toHaveCount(3);
    await expect(page.getByTestId("auto-next")).toContainText("Continuing in");

    // Deleting during the countdown stops it: the step stays until the swipe is done again.
    await page.getByRole("button", { name: "Delete swipe 2" }).click();
    await expect(filled(page)).toHaveCount(2);
    await expect(page.getByTestId("auto-next")).toHaveCount(0);
    await page.waitForTimeout(3500);
    await stepShown(page, "Practice: next slide");
    await play(page, swipeAndBack());
    await expect(filled(page)).toHaveCount(3);
    await stepShown(page, "Practice: previous slide");
    await expect(page.getByTestId("practice")).toHaveAttribute("data-direction", "right");
    expect(await sentKeys(page)).toEqual([]);
  });

  test("another person can practise too: the values fit both, and a person can be removed again", async ({ page }) => {
    test.setTimeout(120_000);
    const newDistance = async () =>
      parseFloat(await page.getByTestId("summary-table").locator("tbody tr").first().locator("td").nth(1).innerText());
    const practise = async (dx: number, dy: number, s: number, title: (t: string) => string) => {
      await play(page, three(-1, dx, dy, s));
      await expect(filled(page)).toHaveCount(3);
      await stepShown(page, title("Practice: previous slide"));
      await play(page, three(1, dx, dy, s));
      await expect(filled(page)).toHaveCount(3);
      await stepShown(page, title("Talk as when presenting"));
      await page.getByTestId("wizard-next").click(); // skipped here, see "talking as when presenting"
    };

    await toPractice(page);
    // Person 1 swipes wide and fast. Alone, nothing about other people is shown.
    await practise(220, 6, 0.28, (t) => t);
    await stepShown(page, "Tuned to you");
    await expect(page.getByTestId("summary-people")).toHaveCount(0);
    const solo = await newDistance();

    // Person 2: their own, empty practice steps. Going back without a swipe drops them again.
    await page.getByTestId("summary-add-person").click();
    await stepShown(page, "Person 2 · Practice: next slide");
    await expect(page.getByTestId("practice-handover")).toContainText("Person 2's turn");
    await expect(filled(page)).toHaveCount(0);
    await page.getByTestId("wizard-back").click();
    await stepShown(page, "Tuned to you");
    await expect(page.getByTestId("summary-people")).toHaveCount(0);

    // Person 2 swipes shorter and slower: the shared values are generous enough for both.
    await page.getByTestId("summary-add-person").click();
    await stepShown(page, "Person 2 · Practice: next slide");
    await practise(130, 16, 0.45, (t) => `Person 2 · ${t}`);
    await stepShown(page, "Tuned to all of you");
    await expect(page.locator("[data-testid=summary-person][data-counts='true']")).toHaveCount(2);
    const group = await newDistance();
    expect(group).toBeLessThan(solo);
    expect(group).toBeLessThan(130 / 40); // person 2's swipes (3.25 hand lengths) clear it

    // Removing person 2 brings back person 1's own values; those are the ones used.
    await page.getByRole("button", { name: "Remove person 2" }).click();
    await stepShown(page, "Tuned to you");
    expect(await newDistance()).toBe(solo);
    await page.getByTestId("summary-use").click();
    const swipe = await swipeSettings(page);
    expect(swipe.distance).toBeCloseTo(solo, 5);
    expect(await sentKeys(page)).toEqual([]);
  });

  test("with the direction reversed, next slide is practised to the right", async ({ page }) => {
    await open(page);
    await waitLive(page);
    await page.evaluate(() => (window as never as { __magicHand: { settings: { getState(): { update(p: object): void } } } }).__magicHand.settings.getState().update({ reverse: true }));
    await page.getByTestId("open-calibrate").click();
    await page.getByTestId("wizard-next").click();
    await stepShown(page, "Your presenting area");
    await play(page, new TraceBuilder().hold(3.4));
    await page.getByTestId("zone-confirm").click();
    await stepShown(page, "Hold your hand still");
    await play(page, new TraceBuilder().hold(1.4));
    await stepShown(page, "Practice: next slide");
    await expect(page.getByTestId("practice")).toHaveAttribute("data-direction", "right");
    await play(page, swipeAndBack()); // left and back: only the way back (right) counts here
    await expect(filled(page)).toHaveCount(1);
  });
});

test.describe("talking as when presenting", () => {
  test("movements as wide as a swipe but slower get a minimum speed; swipes still change slides, talking does not", async ({ page }) => {
    test.setTimeout(120_000);
    await toPractice(page);
    // Brisk practice swipes: 5.5 hand lengths at about 20 hand lengths per s.
    await play(page, three(-1, 220, 6, 0.28));
    await expect(filled(page)).toHaveCount(3);
    await stepShown(page, "Practice: previous slide");
    await play(page, three(1, 220, 6, 0.28));
    await expect(filled(page)).toHaveCount(3);

    await stepShown(page, "Talk as when presenting");
    await expect(page.getByTestId("talk-progress")).toHaveText("0 of 20 s recorded");
    await expect(page.getByTestId("wizard-next")).toHaveText("Skip");
    // About 21 s of explaining: 4.5 hand lengths wide, but at about 11 hand lengths per s.
    const talk = new TraceBuilder().hold(0.5);
    for (let i = 0; i < 14; i++) talk.move(i % 2 ? -180 : 180, 0, 0.4).hold(1.1);
    const talking = play(page, talk);
    await expect(page.getByTestId("talk-count")).not.toHaveAttribute("data-count", "0", { timeout: 10_000 });
    await expect(page.getByTestId("wizard-next")).toHaveText(/Continue with \d+ s/, { timeout: 10_000 });
    await expect(page.getByTestId("talk")).toHaveAttribute("data-done", "true", { timeout: 25_000 });
    await expect(page.getByTestId("auto-next")).toContainText("Recorded. Continuing in");
    await talking;
    expect(await sentKeys(page)).toEqual([]);

    await stepShown(page, "Tuned to you");
    const note = page.getByTestId("summary-talk");
    await expect(note).toHaveAttribute("data-verdict", "separated");
    await expect(note).toContainText("With the new values: none");
    expect(Number(await note.getAttribute("data-before"))).toBeGreaterThan(5);
    const minSpeed = Number(await page.getByTestId("summary-minSpeed").locator("td").nth(1).getAttribute("data-value"));
    expect(minSpeed).toBeGreaterThan(11.5);
    expect(minSpeed).toBeLessThan(17);
    await page.getByTestId("summary-use").click();
    expect((await swipeSettings(page)).minSpeed).toBe(minSpeed);

    // Back in the main view: the wide, slower movement changes nothing, a swipe still does.
    await play(page, new TraceBuilder().hold(0.3).move(180, 0, 0.4).hold(1.2).move(-220, 6, 0.28).hold(0.5));
    expect(await sentKeys(page)).toEqual(["next"]);
  });

  test("skipping it keeps speed and straightness off, and says so", async ({ page }) => {
    test.setTimeout(90_000);
    await toPractice(page);
    await play(page, three(-1, 220, 6, 0.28));
    await expect(filled(page)).toHaveCount(3);
    await stepShown(page, "Practice: previous slide");
    await play(page, three(1, 220, 6, 0.28));
    await expect(filled(page)).toHaveCount(3);
    await stepShown(page, "Talk as when presenting");
    await page.getByTestId("wizard-next").click();
    await expect(page.getByTestId("summary-talk")).toHaveAttribute("data-verdict", "none");
    await expect(page.getByTestId("summary-minSpeed").locator("td").nth(1)).toHaveText("off");
    await page.getByTestId("summary-use").click();
    const swipe = await swipeSettings(page);
    expect([swipe.minSpeed, swipe.minStraightness]).toEqual([0, 0]);
  });
});
