/**
 * `hudPage` and `checkHud` on a real build: the elements of the fixture HUD say what each step
 * shows, the fixture passes, and each fault planted in it fails.
 */
import { expect, test, type Page } from "@playwright/test";
import { failed } from "./drawing-support";
import { check, closeHudApp, visit } from "./hud-support";

declare global {
  var __gwenHud: ((step: string) => Promise<boolean>) | undefined;
}

test.afterAll(closeHudApp);

const ask = (page: Page, step: string): Promise<boolean | undefined> =>
  page.evaluate((name) => globalThis.__gwenHud?.(name), step);

/** Each caller of a corner, in order: its name, and its text or `-` when it takes no place. */
const corner = (page: Page, at: "top-left" | "top-right") =>
  page.locator(`[data-corner="${at}"] > *`).evaluateAll((callers) =>
    callers
      .map((caller) => ({
        name: caller.getAttribute("data-name"),
        text: caller.checkVisibility() ? caller.textContent : "-",
      }))
      // The callers of the system and of the scene are there in every step.
      .filter(({ name }) => name !== "in-system" && name !== "in-scene"),
  );

const texts = async (page: Page): Promise<{ left: unknown[]; right: unknown[] }> => ({
  left: (await corner(page, "top-left")).map(({ text }) => text),
  right: (await corner(page, "top-right")).map(({ text }) => text),
});

const TWO = ["HHHH", "EXTRA LIVES"];

/** The texts of each step, top left then top right. */
const STEPS: Record<string, readonly [left: string[], right: string[]]> = {
  none: [[], []],
  left: [["HHHH"], []],
  right: [[], ["HHHH"]],
  "left-two": [TWO, []],
  "right-two": [[], TWO],
  "same-name": [TWO, []],
  "never-set": [["-", "HHHH"], []],
  emptied: [["-", "HHHH"], []],
  "set-again": [["HHHH"], []],
};

test("the hud page shows each step", async ({ page }) => {
  const errors = await visit(page);
  const names = new Map<string, number>();
  for (const [step, [left, right]] of Object.entries(STEPS)) {
    expect(await ask(page, step), step).toBe(true);
    expect(await texts(page), step).toEqual({ left, right });
    names.set(step, new Set((await corner(page, "top-left")).map(({ name }) => name)).size);
  }
  // Two callers of one name, and two of two names.
  expect([names.get("same-name"), names.get("left-two")]).toEqual([1, 2]);
  expect(errors).toEqual([]);
});

/** The texts on the screen at each display frame while `step` is asked. */
const frames = (page: Page, step: string): Promise<string[]> =>
  page.evaluate(async (name) => {
    const seen: string[] = [];
    let over = false;
    // Asked before the page asks for its own frames: it runs first in each of them.
    const record = (): void => {
      const callers = [...document.querySelectorAll("[data-corner] > *")];
      const shown = callers.filter((caller) => caller.checkVisibility());
      seen.push(shown.map((caller) => caller.textContent).join("|"));
      if (!over) requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
    await globalThis.__gwenHud?.(name);
    over = true;
    return seen;
  }, step);

test("a text set again was on the screen first", async ({ page }) => {
  const errors = await visit(page);
  for (const [step, before, after] of [
    ["emptied", "EXTRA LIVES|HHHH", "HHHH"],
    ["set-again", "EXTRA LIVES", "HHHH"],
  ] as const) {
    const seen = await frames(page, step);
    // A frame is painted once the next one begins: two frames show the first text.
    expect(seen.filter((each) => each === before).length, step).toBeGreaterThanOrEqual(2);
    expect(seen.at(-1), step).toBe(after);
    await ask(page, "none");
  }
  expect(errors).toEqual([]);
});

test("the hud page changes step", async ({ page }) => {
  const errors = await visit(page);
  await ask(page, "left-two");
  await ask(page, "right");
  expect(await texts(page)).toEqual({ left: [], right: ["HHHH"] });
  for (const step of ["emptied", "emptied"]) {
    await ask(page, step);
    expect(await texts(page)).toEqual({ left: ["-", "HHHH"], right: [] });
  }
  // `toString` is a key of every object, not a step.
  for (const unknown of ["nothing", "toString", ""]) {
    expect(await ask(page, unknown), unknown).toBe(false);
    expect(await texts(page), unknown).toEqual({ left: ["-", "HHHH"], right: [] });
  }
  expect(errors).toEqual([]);
});

test("the hud fixture passes", async ({ browser }) => {
  // One screenshot of each step at each density, four times the pixels at density 2.
  test.slow();
  const errors: string[] = [];
  expect(await check(browser, { errors })).toEqual([]);
  expect(await check(browser, { density: 2, errors })).toEqual([]);
  expect(errors).toEqual([]);
});

test("planted hud faults", async ({ browser }) => {
  test.slow();
  const faults: Record<string, string> = {
    "corner-left": "corner",
    "corner-right": "corner",
    "same-name": "same-name",
    "stack-left": "stack",
    "stack-right": "stack",
    "never-set": "empty",
    emptied: "empty",
    "set-again": "set-again",
  };
  for (const [fault, name] of Object.entries(faults)) {
    const findings = await check(browser, { fault });
    expect.soft(failed(findings), fault).toEqual([name]);
    for (const finding of findings) {
      expect.soft(finding.code).toBe("CONFORMANCE:DRAWING");
      expect.soft(finding.hint).not.toBe("");
    }
  }
});

test("planted life faults", async ({ browser }) => {
  test.slow();
  // Each fault has the name of its case.
  const faults = ["owners", "leaves", "sleeps", "pool", "modal", "viewports", "click"];
  for (const fault of faults) {
    const findings = await check(browser, { fault });
    expect.soft(failed(findings), fault).toEqual([fault]);
    for (const finding of findings) {
      expect.soft(finding.code).toBe("CONFORMANCE:DRAWING");
      expect.soft(finding.hint).not.toBe("");
    }
  }
});

test("planted written text faults", async ({ browser }) => {
  test.slow();
  // Each fault has the name of its case.
  for (const fault of ["escaped", "spaces", "newline", "no-wrap"]) {
    const findings = await check(browser, { fault });
    expect.soft(failed(findings), fault).toEqual([fault]);
    for (const finding of findings) {
      expect.soft(finding.code).toBe("CONFORMANCE:DRAWING");
      expect.soft(finding.hint).not.toBe("");
    }
  }
});

test("written text cases on a page with no ink", async ({ browser }) => {
  const messages = (await check(browser, { fault: "blank" })).map(({ message }) => message);
  expect(messages.filter((each) => /"(escaped|spaces|newline|no-wrap)"/.test(each))).toEqual([
    'case "escaped": no text shown',
    'case "spaces": no text shown',
    'case "newline": no text shown',
    'case "no-wrap": no text shown',
  ]);
});

test("hud page with no ink", async ({ browser }) => {
  expect(failed(await check(browser, { fault: "blank" }))).toEqual([
    "corner",
    "same-name",
    "stack",
    "empty",
    "set-again",
    "escaped",
    "spaces",
    "newline",
    "no-wrap",
    "owners",
    "leaves",
    "sleeps",
    "pool",
    "modal",
    "viewports",
    "click",
  ]);
});
