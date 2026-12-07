import { TraceBuilder } from "../support/traces.ts";
import { expect, test } from "./fixtures.ts";
import { open, play, sentKeys, trayAction, updateSettings, waitLive, type BrowserRecord } from "./helpers.ts";

test.describe("app shell", () => {
  test.beforeEach(async ({ page }) => {
    await open(page);
    await waitLive(page);
  });

  test("main view has exactly the three main buttons plus Present", async ({ page, externalRequests }) => {
    const tools = page.getByTestId("toolbar").getByRole("button");
    await expect(tools).toHaveText(["Calibrate", "Help", "Preferences"]);
    await expect(page.getByTestId("present")).toBeVisible();
    expect(externalRequests).toEqual([]);
  });

  test("event list and stats are hidden until the developer shortcut", async ({ page }) => {
    await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
    await expect(page.getByTestId("events")).toHaveCount(0);
    await expect(page.getByTestId("dev-stats")).toHaveCount(0);
    await page.keyboard.press("Control+Shift+D");
    await expect(page.getByTestId("dev-stats")).toBeVisible();
    await expect(page.getByTestId("events")).toContainText("Next slide");
    await page.getByTestId("open-preferences").click();
    await expect(page.getByTestId("developer")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+Shift+D");
    await expect(page.getByTestId("dev-stats")).toHaveCount(0);
  });

  test("preferences: hand, direction and sensitivity apply immediately and persist", async ({ page }) => {
    await page.getByTestId("open-preferences").click();
    const prefs = page.getByTestId("preferences");
    await prefs.getByTestId("pref-hand").getByRole("radio", { name: "Left" }).click();
    await prefs.getByTestId("pref-direction").getByRole("radio", { name: "To the right" }).click();
    await prefs.getByTestId("pref-sensitivity").getByRole("radio", { name: "Calm" }).click();
    await expect(prefs.getByTestId("pref-hand").getByRole("radio", { name: "Left" })).toHaveAttribute("aria-checked", "true");

    // Right hand (the synthetic hand is labelled "right") no longer triggers.
    await play(page, new TraceBuilder().calibrated().move(-200, 0, 0.25).hold(0.3));
    expect(await sentKeys(page)).toEqual([]);

    await page.reload();
    await waitLive(page);
    await page.getByTestId("open-preferences").click();
    await expect(prefs.getByTestId("pref-hand").getByRole("radio", { name: "Left" })).toHaveAttribute("aria-checked", "true");
    await expect(prefs.getByTestId("pref-direction").getByRole("radio", { name: "To the right" })).toHaveAttribute("aria-checked", "true");
    await expect(prefs.getByTestId("pref-sensitivity").getByRole("radio", { name: "Calm" })).toHaveAttribute("aria-checked", "true");
  });

  test("segmented controls work with the keyboard", async ({ page }) => {
    await page.getByTestId("open-preferences").click();
    const either = page.getByTestId("pref-hand").getByRole("radio", { name: "Either" });
    await either.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("pref-hand").getByRole("radio", { name: "Right" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("pref-hand").getByRole("radio", { name: "Right" })).toBeFocused();
  });

  test("language can be switched in preferences", async ({ page }) => {
    await page.getByTestId("open-preferences").click();
    await page.getByTestId("pref-language").getByRole("radio", { name: "Deutsch" }).click();
    await expect(page.getByTestId("toolbar").getByRole("button")).toHaveText(["Kalibrieren", "Hilfe", "Einstellungen"]);
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
  });

  test("delete all saved data (MHR08) returns to defaults and clears storage", async ({ page }) => {
    await updateSettings(page, { preferredHand: "left", reverse: true });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => localStorage.getItem("magic-hand.settings"))).not.toBeNull();
    await page.getByTestId("open-preferences").click();
    await page.getByTestId("delete-data").click();
    await page.getByTestId("delete-confirm").click();
    await expect(page.getByText("Deleted. No data is stored anymore.")).toBeVisible();
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => localStorage.getItem("magic-hand.settings"))).toBeNull();
    await expect(page.getByTestId("pref-hand").getByRole("radio", { name: "Either" })).toHaveAttribute("aria-checked", "true");
  });

  test("help: tabs, troubleshooting and privacy statement", async ({ page }) => {
    await page.getByTestId("open-help").click();
    const help = page.getByTestId("help");
    await expect(help).toContainText("Hold your hand still");
    await help.getByRole("radio", { name: "Troubleshooting" }).click();
    await help.getByText("The slide does not change").click();
    await expect(help).toContainText("Accessibility permission");
    await help.getByRole("radio", { name: "Privacy" }).click();
    await expect(help).toContainText("No images, videos or hand data are stored or transmitted");
    await page.keyboard.press("Escape");
    await expect(help).toHaveCount(0);
  });

  test("help describes the configured swipe direction", async ({ page }) => {
    await updateSettings(page, { reverse: true });
    await page.getByTestId("open-help").click();
    await expect(page.getByTestId("help")).toContainText("Swipe briskly to the right: next slide.");
  });

  test("Present collapses to the pill; gestures keep working; expand returns", async ({ page }) => {
    await page.getByTestId("present").click();
    const pill = page.getByTestId("pill");
    await expect(pill).toBeVisible();
    await expect(page.getByTestId("toolbar")).toHaveCount(0);
    await expect(pill).toContainText("Hold your hand still");
    await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
    await expect(pill).toContainText("Ready");
    await expect(pill).toContainText("Next slide");
    expect(await sentKeys(page)).toEqual(["next"]);
    await page.getByTestId("pill-pause").click();
    await expect(pill).toContainText("Paused");
    await page.getByTestId("pill-pause").click();
    await expect(pill).toContainText("Ready");
    await page.getByTestId("pill-expand").click();
    await expect(page.getByTestId("toolbar")).toBeVisible();
  });

  test("the bar can be hidden: gestures keep working, the tray icon brings it back", async ({ page }) => {
    await page.getByTestId("present").click();
    const pill = page.getByTestId("pill");
    await expect(pill).toBeVisible();
    await page.getByTestId("pill-hide").click();
    await expect(pill).toBeHidden();
    await expect(page.getByTestId("pill-camera")).toBeHidden();
    await expect(page.locator("html")).toHaveAttribute("data-pill-hidden", "true");
    await expect.poll(() => page.evaluate(() => (window as unknown as BrowserRecord).__pillGhost)).toBe(true);
    // Nothing is drawn: no element bigger than the 2 px video placeholder is visible.
    const drawn = await page.locator(".stage *").evaluateAll((els) =>
      els.filter((e) => { const r = e.getBoundingClientRect(); return getComputedStyle(e).visibility !== "hidden" && r.width > 2 && r.height > 2; }).length);
    expect(drawn).toBe(0);

    await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
    expect(await sentKeys(page)).toEqual(["next"]);

    await trayAction(page, "toggle");
    await expect(pill).toBeVisible();
    await expect(pill).toContainText("Next slide");
    await expect.poll(() => page.evaluate(() => (window as unknown as BrowserRecord).__pillGhost)).toBe(false);
    await trayAction(page, "toggle");
    await expect(pill).toBeHidden();
  });

  test("presenting can start with the bar hidden (preference)", async ({ page }) => {
    await page.getByTestId("open-preferences").click();
    await page.getByTestId("pref-pill-start").getByRole("radio", { name: "Hidden" }).click();
    await page.keyboard.press("Escape");
    await page.getByTestId("present").click();
    await expect(page.getByTestId("pill")).toBeHidden();
    // "Show Magic Hand" in the tray (or a second launch) shows the bar.
    await trayAction(page, "show");
    await expect(page.getByTestId("pill")).toBeVisible();
    await page.getByTestId("pill-expand").click();
    await expect(page.locator("html")).toHaveAttribute("data-pill-hidden", "false");
    await trayAction(page, "toggle"); // no bar to hide in the normal window
    await expect(page.getByTestId("toolbar")).toBeVisible();
    await page.getByTestId("present").click();
    await expect(page.getByTestId("pill")).toBeHidden();
  });

  test("Quit on the bar turns the camera off and ends the app", async ({ page }) => {
    await page.getByTestId("present").click();
    await page.getByTestId("pill-quit").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as BrowserRecord).__quit)).toBe(true);
    expect(await page.locator("video.camera").evaluate((v: HTMLVideoElement) => v.srcObject)).toBeNull();
  });

  test("the bar shows what Magic Hand sees, briefly replaced by what happened", async ({ page }) => {
    await page.getByTestId("present").click();
    const status = page.getByTestId("pill-status");
    await play(page, new TraceBuilder().calibrated().hold(0.2));
    await expect(status).toHaveText("Hand seen");
    await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3));
    await expect(status).toHaveText("← Next slide");
    await play(page, new TraceBuilder().hold(0.1).gap(1.8));
    await expect(status).toHaveText("No hand in view");
  });

  test("almost a swipe: explained in the bar and next to the hand, but not as a toast", async ({ page }) => {
    // The movement counts as stopped once the 0.5 s swipe window has slid past it.
    const playing = play(page, new TraceBuilder().calibrated().move(-70, 0, 0.25).hold(1.5));
    await expect(page.getByTestId("reason")).toHaveAttribute("visibility", "visible");
    await expect(page.getByTestId("reason")).toContainText("Too slow");
    await playing;
    await expect(page.getByTestId("toast")).toHaveCount(0);
    expect(await sentKeys(page)).toEqual([]);
  });

  test("explains an ignored diagonal swipe a few times, then stops", async ({ page }) => {
    await play(page, new TraceBuilder().calibrated().move(-90, 160, 0.25).hold(0.5));
    await expect(page.getByTestId("toast")).toContainText("swipe more horizontally");
    await updateSettings(page, { hints: { "toast.ignored_dir": 5 } });
    await play(page, new TraceBuilder().hold(0.6).move(-90, 160, 0.25).hold(0.3));
    await expect(page.getByTestId("toast")).toHaveCount(0);
  });

  test("a ring fills around the palm while holding still", async ({ page }) => {
    const done = play(page, new TraceBuilder().hold(0.7));
    await expect(page.locator(".arm-ring")).toHaveAttribute("visibility", "visible");
    await done;
  });
});

test.describe("multiple presenters", () => {
  test.use({ locale: "de-CH" });

  test("automatic mode switches between speaking person, most active person or both", async ({ page }) => {
    await open(page);
    await waitLive(page);
    await updateSettings(page, { maxPeople: 4 }); // several presenters (the default is only me)
    await page.getByTestId("open-preferences").click();
    await expect(page.getByTestId("pref-signal")).toHaveCount(0);
    await page.getByTestId("pref-speaker").getByRole("radio", { name: "Automatisch" }).click();
    const signal = page.getByTestId("pref-signal");
    await expect(signal.getByRole("radio")).toHaveText(["Sprechende Person", "Aktivste Person", "Beides"]);
    await signal.getByRole("radio", { name: "Aktivste Person" }).click();
    await expect(page.getByTestId("preferences")).toContainText("Wer sich am meisten bewegt");
    await page.reload();
    await waitLive(page);
    await page.getByTestId("open-preferences").click();
    await expect(page.getByTestId("pref-signal").getByRole("radio", { name: "Aktivste Person" })).toHaveAttribute("aria-checked", "true");
  });
});

test("Help > Try it now: shows what was recognised without sending keys", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await page.getByTestId("open-help").click();
  await page.getByTestId("try-it").click();
  await expect(page.getByTestId("try-panel")).toContainText("hold a hand still");
  await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(1.2).move(-90, 160, 0.25).hold(0.3));
  await expect(page.getByTestId("try-result")).toContainText("Too diagonal");
  await expect(page.getByTestId("try-panel")).toContainText("1 swipe recognised");
  expect(await sentKeys(page)).toEqual([]);
});

test("Help > Try it now: a swipe that stops short says what to do", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await page.getByTestId("open-help").click();
  await page.getByTestId("try-it").click();
  await play(page, new TraceBuilder().calibrated().move(-70, 0, 0.25).hold(0.8));
  await expect(page.getByTestId("try-result")).toContainText("swipe a bit further and faster");
});

test("pill warns when the slide keys would go to another app", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await page.getByTestId("present").click();
  await expect(page.getByTestId("pill-focus-warning")).toHaveCount(0);
  await page.evaluate(() => ((window as unknown as { __frontmostApp: object }).__frontmostApp = { name: "Slack", id: "com.tinyspeck.slackmacgap" }));
  await expect(page.getByTestId("pill-focus-warning")).toContainText("Keys go to: Slack", { timeout: 5000 });
  await page.evaluate(() => ((window as unknown as { __frontmostApp: object }).__frontmostApp = { name: "Keynote", id: "com.apple.iWork.Keynote" }));
  await expect(page.getByTestId("pill-focus-warning")).toHaveCount(0, { timeout: 5000 });
});

test("camera turns itself off after nobody was in view for the configured time", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await updateSettings(page, { autoPauseMinutes: 5 });
  const empty = (t: number) => ({ t, width: 640, height: 480, hands: [], poses: [] });
  await page.evaluate((f) => (window as unknown as { __magicHand: { playRaw(f: object[]): Promise<void> } }).__magicHand.playRaw(f),
    [empty(100), empty(200), empty(100 + 5 * 60 + 1)]);
  await expect(page.getByTestId("paused")).toContainText("Nobody was in view for 5 minutes");
  await expect.poll(() => page.locator("video.camera").evaluate((v: HTMLVideoElement) => v.srcObject)).toBeNull();
});

test("sound option can be turned on (off by default)", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await page.getByTestId("open-preferences").click();
  const sw = page.getByRole("switch", { name: "Sound on slide change" });
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
});

test("the browser preview says that keys and the floating bar need the installed app", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await expect(page.getByTestId("preview-notice")).toContainText("no keys are sent to PowerPoint");
  await page.getByTestId("present").click();
  await expect(page.getByTestId("pill")).toContainText("Preview");
});

test("presenting shows a large floating camera with the hand overlay; smaller options in preferences", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await page.getByTestId("present").click();
  await expect(page.getByTestId("pill-camera")).toBeVisible();
  await expect(page.locator(".view-pill .hand-layer")).toBeVisible();
  await page.getByTestId("pill-expand").click();
  await page.getByTestId("open-preferences").click();
  await page.getByTestId("pref-pill-camera").getByRole("radio", { name: "Small" }).click();
  await page.keyboard.press("Escape");
  await page.getByTestId("present").click();
  await expect(page.getByTestId("pill-camera")).toHaveCount(0);
  await expect(page.locator(".view-pill .hand-layer")).toBeHidden();
});

test("the orange trail only appears while the hand moves, not as a dot on a resting hand", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await play(page, new TraceBuilder().calibrated().hold(0.4));
  await expect(page.locator(".trail")).toHaveAttribute("d", "");
  const moving = play(page, new TraceBuilder(30, 20).hold(0.1).move(-60, 0, 0.3).hold(0.05));
  await expect(page.locator(".trail")).toHaveAttribute("d", /L/);
  await moving;
});

test("a pause shortcut owned by another app is not advertised", async ({ page }) => {
  await page.addInitScript(() => ((window as unknown as { __shortcutTaken: boolean }).__shortcutTaken = true));
  await open(page);
  await waitLive(page);
  await page.getByTestId("open-preferences").click();
  await expect(page.getByTestId("pref-shortcut")).toHaveAttribute("data-unavailable", "true");
  await expect(page.getByTestId("preferences")).toContainText("another app already uses this shortcut");
  await page.getByTestId("open-help").click();
  await expect(page.getByTestId("help")).toContainText("with the button on the bar while presenting");
});

test("'only with an open hand' (on by default): a fist changes nothing and is explained", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3), {}, { fist: true });
  expect(await sentKeys(page)).toEqual([]);
  await expect(page.getByTestId("toast")).toHaveText("Not recognised: swipe with an open hand");

  // Switched off, a fist swipes too.
  await page.getByTestId("open-preferences").click();
  await page.getByRole("switch", { name: "Only with an open hand" }).click();
  await page.keyboard.press("Escape");
  await play(page, new TraceBuilder().calibrated().move(-160, 0, 0.25).hold(0.3), {}, { fist: true });
  expect(await sentKeys(page)).toEqual(["next"]);
});

test("'only me' (the default) hides the speaker selection; more people show it", async ({ page }) => {
  await open(page);
  await waitLive(page);
  await page.getByTestId("open-preferences").click();
  await expect(page.getByTestId("pref-max-people").getByRole("radio", { name: "Only me" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("pref-speaker")).toHaveCount(0);
  await expect(page.getByTestId("preferences")).toContainText("follows one person");
  await page.getByTestId("pref-max-people").getByRole("radio", { name: "3" }).click();
  await expect(page.getByTestId("pref-speaker")).toBeVisible();
  await page.getByTestId("pref-max-people").getByRole("radio", { name: "Only me" }).click();
  await expect(page.getByTestId("pref-speaker")).toHaveCount(0);
});
