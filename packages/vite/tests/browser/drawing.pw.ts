/** `checkDrawing` on a real build: a small renderer passes, and each fault planted in it fails. */
import { setTimeout as delay } from "node:timers/promises";
import { expect, test, type Browser } from "@playwright/test";
import { check, closeDrawingApp, failed, type Run } from "./drawing-support";

const CASES = [
  "size",
  "anchor",
  "anchor-outside",
  "order",
  "opacity",
  "visible",
  "round",
  "rotation",
  "scale",
  "sleep",
  "pool",
  "modal-pool",
  "no-transform",
  "equal-order",
  "half-order",
  "picture-frame",
  "picture-opacity",
  "picture-rotation",
  "picture-scale",
  "picture-pixelated",
  "picture-order",
  "size-none",
  "size-side",
  "size-repeat",
  "size-set",
  "pool-no-transform",
  "modal-pool-no-transform",
  "woke",
  "reused",
];

/** The cases that draw a picture. */
const PICTURES = CASES.filter((name) => /^(picture|size)-/.test(name));

test.afterAll(closeDrawingApp);

test("fixture passes", async ({ browser }) => {
  const errors: string[] = [];
  expect(await check(browser, { errors })).toEqual([]);
  expect(await check(browser, { density: 2, errors })).toEqual([]);
  // A game may fail on an error line: the drawing page prints none.
  expect(errors).toEqual([]);
});

test("planted faults", async ({ browser }) => {
  test.slow();
  const faults: Record<string, readonly string[]> = {
    size: ["size"],
    anchor: ["anchor", "anchor-outside"],
    order: ["order", "half-order", "picture-order"],
    opacity: ["opacity", "reused"],
    visible: ["visible"],
    round: ["round"],
    rotation: ["rotation"],
    scale: ["scale"],
    sleep: ["sleep"],
    pool: ["pool", "modal-pool", "pool-no-transform", "modal-pool-no-transform"],
    "no-transform": ["no-transform"],
    "modal-pool": ["modal-pool", "modal-pool-no-transform"],
    "equal-order": ["equal-order"],
    "half-order": ["half-order"],
  };
  for (const [fault, cases] of Object.entries(faults)) {
    const findings = await check(browser, { fault });
    expect.soft(failed(findings), fault).toEqual(cases);
    for (const finding of findings) {
      expect.soft(finding.code).toBe("CONFORMANCE:DRAWING");
      expect.soft(finding.hint).not.toBe("");
    }
  }
});

/** Plants `fault`: only `cases` fail. */
async function fails(browser: Browser, fault: string, ...cases: string[]): Promise<void> {
  expect(failed(await check(browser, { fault }))).toEqual(cases);
}

test("pooled with no transform", async ({ browser }) => {
  await fails(browser, "bare-pool", "pool-no-transform");
});

test("released under the modal scene with no transform", async ({ browser }) => {
  await fails(browser, "bare-modal", "modal-pool-no-transform");
});

test("an actor that woke", async ({ browser }) => {
  await fails(browser, "wake", "woke");
});

test("an actor acquired again", async ({ browser }) => {
  await fails(browser, "stale", "reused");
});

test("a reused look drawn twice", async ({ browser }) => {
  await fails(browser, "twice", "reused");
});

test("a look always visible", async ({ browser }) => {
  await fails(browser, "always", "sleep", "pool-no-transform", "modal-pool-no-transform");
});

test("edge rule", async ({ browser }) => {
  // Turned 5 degrees too far: the edges forgive 1 CSS px, not a wrong angle.
  expect(failed(await check(browser, { fault: "tilt" }))).toEqual(["rotation", "picture-rotation"]);
  // Half a px to the right: only the round and the turned looks are forgiven.
  expect(failed(await check(browser, { fault: "nudge" }))).toEqual(
    CASES.filter((name) => name !== "round" && name !== "rotation"),
  );
  // 2 px to the right: nothing is forgiven.
  expect(failed(await check(browser, { fault: "shift" }))).toEqual(CASES);
});

test("blank page", async ({ browser }) => {
  expect(failed(await check(browser, { fault: "blank" }))).toEqual(CASES);
});

test("unfit page", async ({ browser }) => {
  const message = async (run: Run): Promise<string[]> => failed(await check(browser, run));
  expect(await message({ viewport: { width: 400, height: 300 } })).toEqual([
    expect.stringContaining("400x300"),
  ]);
  expect(await message({ scale: 2 })).toEqual([expect.stringContaining("density 2, not 1")]);
  expect(await message({ html: "<p>Another page</p>" })).toEqual([
    expect.stringContaining("drawingPage"),
  ]);
});

test("the pictures pass", async ({ browser }) => {
  const errors: string[] = [];
  expect(await check(browser, { errors })).toEqual([]);
  expect(await check(browser, { density: 2, errors })).toEqual([]);
  expect(errors).toEqual([]);
  expect(PICTURES).toHaveLength(10);
  await fails(browser, "no-picture", ...PICTURES);
});

test("planted picture faults", async ({ browser }) => {
  test.slow();
  const faults: Record<string, readonly string[]> = {
    "picture-frame": ["picture-frame", "size-none", "size-side", "size-set"],
    "picture-opacity": ["picture-opacity"],
    "picture-rotation": ["picture-rotation"],
    "picture-scale": ["picture-scale"],
    // `pixelated` ignored: the cases that enlarge a picture.
    blurred: PICTURES.filter((name) => !["size-none", "size-repeat"].includes(name)),
    // One kind always in front: the order is one for both.
    "pictures-front": ["picture-order"],
    "pictures-back": ["picture-order"],
    "size-none": ["size-none"],
    "size-side": ["size-side", "size-set"],
    "size-repeat": ["size-repeat"],
    "size-set": ["size-set"],
  };
  for (const [fault, cases] of Object.entries(faults)) {
    expect.soft(failed(await check(browser, { fault })), fault).toEqual(cases);
  }
});

test("a picture that never loads", async ({ browser }) => {
  for (const fault of ["never", "reject"]) {
    await fails(browser, fault, "the pictures of the page did not load");
  }
  // Ready comes after the loads.
  expect(await check(browser, { fault: "late" })).toEqual([]);
});

test("a page that refuses data url pictures", async ({ browser }) => {
  // The app is built before the limit starts.
  expect(await check(browser)).toEqual([]);
  const found = async (run: Run): Promise<string[] | string> =>
    Promise.race([
      check(browser, { csp: "img-src 'self'", ...run }).then(failed),
      delay(15_000, "checkDrawing did not return", { ref: false }),
    ]);
  // Neither the page nor the reference can load them.
  expect(await found({})).toEqual(["the pictures of the page did not load"]);
  // A page that says it is ready: the reference still cannot be drawn.
  expect(await found({ fault: "no-load" })).toEqual([
    "the reference of the page is not a PNG of the viewport",
  ]);
  // A page that is not ready is not compared: the check loads no picture on it.
  const errors: string[] = [];
  const html = `<meta http-equiv="Content-Security-Policy" content="img-src 'self'">`;
  expect(await found({ html, errors })).toEqual([expect.stringContaining("drawingPage")]);
  expect(errors).toEqual([]);
});
