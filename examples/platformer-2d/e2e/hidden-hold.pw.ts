import { expect, test, type Page } from "@playwright/test";
import { openExample, snap, waitForRunning } from "./probe";

/** The tab is hidden or shown in the page: the page keeps its rAF, only `visibilityState` moves. */
async function setVisibility(page: Page, state: "hidden" | "visible"): Promise<void> {
  await page.evaluate((next) => {
    Object.defineProperty(document, "visibilityState", { value: next, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

async function reasons(page: Page): Promise<string[] | undefined> {
  return (await snap(page))?.simulationHoldReasons;
}

/** Wait until `frames` more frames ran, held or not. */
async function framesPass(page: Page, frames: number): Promise<void> {
  const base = (await snap(page))?.frameCount ?? 0;
  await expect
    .poll(async () => (await snap(page))?.frameCount ?? 0, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(base + frames);
}

test("a hidden tab holds with reason hidden and runs 0 step", async ({ page }) => {
  await openExample(page);
  await waitForRunning(page);
  const running = (await snap(page))?.steps ?? 0;
  await expect
    .poll(async () => (await snap(page))?.steps ?? 0, { timeout: 15_000 })
    .toBeGreaterThan(running);

  await setVisibility(page, "hidden");
  await expect.poll(() => reasons(page), { timeout: 15_000 }).toEqual(["hidden"]);
  await framesPass(page, 1);
  const held = await snap(page);
  await framesPass(page, 5);
  const later = await snap(page);

  expect({
    reasons: later?.simulationHoldReasons,
    stepsGrew: (later?.steps ?? 0) - (held?.steps ?? 0),
    framesGrew: (later?.frameCount ?? 0) > (held?.frameCount ?? 0),
  }).toEqual({ reasons: ["hidden"], stepsGrew: 0, framesGrew: true });
});

test("a tab shown again runs at most 1 step on the first frame", async ({ page }) => {
  await openExample(page);
  await waitForRunning(page);
  await setVisibility(page, "hidden");
  await expect.poll(() => reasons(page), { timeout: 15_000 }).toEqual(["hidden"]);
  await framesPass(page, 2);
  const held = await snap(page);

  await setVisibility(page, "visible");
  await expect
    .poll(async () => (await snap(page))?.stepsAtFirstShownTick, { timeout: 15_000 })
    .not.toBeNull();
  const shown = await snap(page);
  expect(
    (shown?.stepsAtFirstShownTick ?? Number.NaN) - (held?.steps ?? 0),
    "steps of the first frame back",
  ).toBeLessThanOrEqual(1);
  await expect.poll(() => reasons(page), { timeout: 15_000 }).toEqual([]);
});

test("hide twice keeps one hold and show without hide keeps none", async ({ page }) => {
  await openExample(page);
  await waitForRunning(page);

  await setVisibility(page, "visible");
  await framesPass(page, 2);
  expect(await reasons(page), "show without hide").toEqual([]);

  await setVisibility(page, "hidden");
  await setVisibility(page, "hidden");
  await expect.poll(() => reasons(page), { timeout: 15_000 }).toEqual(["hidden"]);
  await framesPass(page, 2);
  expect(await reasons(page), "hide twice").toEqual(["hidden"]);

  await setVisibility(page, "visible");
  await expect.poll(() => reasons(page), { timeout: 15_000 }).toEqual([]);
});
