/** `checkDrawing` on a real build: a small renderer passes, and each fault planted in it fails. */
import { setTimeout as delay } from "node:timers/promises";
import { expect, firefox, test, type Browser } from "@playwright/test";
import { check, closeDrawingApp, failed, type Run, type Under } from "./drawing-support";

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
  "equal-order",
  "half-order",
  "picture-frame",
  "picture-flip-x",
  "picture-flip-y",
  "no-transform",
  "picture-tint",
  "picture-opacity",
  "picture-repeat",
  "picture-anchor",
  "picture-rotation",
  "picture-scale",
  "picture-pixelated",
  "picture-smooth",
  "picture-order",
  "reorder",
  "picture-reorder",
  "tint-turned",
  "size-none",
  "size-side",
  "size-repeat",
  "size-set",
  "picture-svg",
  "pool-no-transform",
  "modal-pool-no-transform",
  "woke",
  "reused",
  "scene-sleep",
  "picture-frame-repeat",
  "picture-late-size",
  "picture-late-frame",
  "picture-late-opacity",
  "picture-late-tint",
  "box-late-size",
  "box-late-color",
  "picture-svg-stretch",
  "picture-svg-bands",
];

/** The cases that stretch an SVG that says its size. */
const STRETCHED = ["picture-svg-stretch", "picture-svg-bands"];

/** The cases that draw a picture. */
const PICTURES = CASES.filter((name) => /^(picture|tint|size)-/.test(name));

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
    size: ["size", "box-late-size"],
    anchor: ["anchor", "anchor-outside"],
    order: ["order", "half-order", "picture-order", "reorder", "picture-reorder"],
    opacity: ["opacity", "reused"],
    visible: ["visible"],
    round: ["round"],
    rotation: ["rotation"],
    scale: ["scale"],
    sleep: ["sleep"],
    pool: ["pool", "modal-pool", "pool-no-transform", "modal-pool-no-transform", "scene-sleep"],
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

test("a look of a scene asleep under the page", async ({ browser }) => {
  await fails(browser, "scene-asleep", "scene-sleep");
});

/** A game with that `under` scene is told to add the line of the guide, and nothing else. */
async function told(browser: Browser, under: Under): Promise<void> {
  const findings = await check(browser, { under });
  expect(failed(findings)).toEqual(['the game has no kept scene "drawing-under"']);
  expect(findings[0]?.hint).toContain(
    'export const Under = defineScene("drawing-under", drawingPage(visual), { keepAlive: true });',
  );
}

test("a game with no scene under the page", async ({ browser }) => {
  await told(browser, "none");
});

test("a scene under the page that is not kept", async ({ browser }) => {
  await told(browser, "plain");
});

/** A renderer that throws is not a game with no scene under the page: its error lines. */
async function broken(browser: Browser, fault: string): Promise<string[]> {
  const errors: string[] = [];
  expect(failed(await check(browser, { fault, errors }))).toEqual([
    "the page is not ready: it does not run drawingPage",
  ]);
  return errors.filter((line) => line.includes("renderer broke"));
}

test("a renderer that throws under the page", async ({ browser }) => {
  expect(await broken(browser, "throws")).not.toEqual([]);
});

test("a renderer that throws on the page", async ({ browser }) => {
  // The page is pushed once, not again each time the scene under it wakes.
  const lines = await broken(browser, "picture-throws");
  expect(lines.filter((line) => line.includes("CORE:PLUGIN_RUNTIME_ERROR"))).toHaveLength(1);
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

/** The cases that turn a picture. */
const TURNED = ["picture-rotation", "tint-turned"];

test("a turned picture turned the other way", async ({ browser }) => {
  await fails(browser, "picture-reversed", ...TURNED);
});

test("a turned picture turned about a wrong pivot", async ({ browser }) => {
  // About its top left corner: the picture stays in its cell.
  await fails(browser, "picture-pivot", ...TURNED);
});

test("edge rule", async ({ browser }) => {
  // Turned 5 degrees too far: the edges forgive 1 CSS px, not a wrong angle.
  expect(failed(await check(browser, { fault: "tilt" }))).toEqual([
    "rotation",
    "picture-rotation",
    "tint-turned",
  ]);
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
  expect(PICTURES).toHaveLength(26);
  await fails(browser, "no-picture", ...PICTURES);
});

test("an SVG loaded by a plain Image", async ({ browser }) => {
  // The browser sizes it 300 by 150: its texels are not where the sheet has them.
  await fails(browser, "svg-plain", "picture-svg");
});

test("a file drawn at the size of its box, in Firefox", async ({ browser }) => {
  test.slow();
  /** The stretch cases that fail: another case may differ there for another reason. */
  const stretched = async (on: Browser, run: Run): Promise<string[]> => {
    const seen = failed(await check(on, run));
    // A page that is not compared names no case.
    expect(seen.filter((name) => !CASES.includes(name))).toEqual([]);
    return seen.filter((name) => STRETCHED.includes(name));
  };
  const fault = "picture-at-box";
  const fox = await firefox.launch();
  try {
    expect(await stretched(fox, { fault })).toEqual(STRETCHED);
    expect(await stretched(fox, {})).toEqual([]);
    // Chromium stretches such a draw: the kept ratio fails the cases, not the fault.
    expect(await stretched(browser, { fault })).toEqual([]);
  } finally {
    await fox.close();
  }
});

test("a sized SVG written with no ratio", async ({ browser }) => {
  await fails(browser, "picture-no-ratio", "picture-svg-bands");
});

test("planted picture faults", async ({ browser }) => {
  test.slow();
  const faults: Record<string, readonly string[]> = {
    "picture-frame": [
      "picture-frame",
      "picture-anchor",
      "size-none",
      "size-side",
      "size-set",
      "picture-svg",
      "picture-frame-repeat",
      "picture-late-frame",
      ...STRETCHED,
    ],
    "picture-opacity": ["picture-opacity", "picture-late-opacity"],
    "picture-rotation": ["picture-rotation", "tint-turned"],
    "picture-scale": ["picture-scale"],
    // `pixelated` ignored: the cases that enlarge a pixelated picture.
    blurred: PICTURES.filter(
      (name) => !["picture-repeat", "picture-smooth", "size-none", "size-repeat"].includes(name),
    ),
    // One kind always in front: the order is one for both.
    "pictures-front": ["picture-order"],
    "pictures-back": ["picture-order", "picture-reorder"],
    "size-none": ["size-none"],
    "size-side": ["size-side", "size-set", "picture-late-size", "picture-late-frame"],
    "size-repeat": ["size-repeat"],
    "size-set": ["size-set", "picture-late-size", "picture-late-frame"],
  };
  for (const [fault, cases] of Object.entries(faults)) {
    expect.soft(failed(await check(browser, { fault })), fault).toEqual(cases);
  }
});

test("a frame repeated as the whole file", async ({ browser }) => {
  await fails(browser, "repeat-file", "picture-frame-repeat");
});

test("a picture painted wrong", async ({ browser }) => {
  test.slow();
  await fails(browser, "flip-x", "picture-flip-x", "picture-anchor");
  await fails(browser, "flip-y", "picture-flip-y", "picture-anchor");
  await fails(browser, "picture-tint", "picture-tint", "tint-turned", "picture-late-tint");
  const repeated = ["picture-repeat", "size-repeat", "picture-svg", "picture-frame-repeat"];
  await fails(browser, "picture-repeat", ...repeated);
  await fails(browser, "picture-anchor", "picture-anchor", "picture-svg");
});

test("a smooth picture drawn wrong", async ({ browser }) => {
  // `pixelated: false` ignored, then a smooth picture mirrored.
  await fails(browser, "hard", "picture-smooth");
  await fails(browser, "mirror-smooth", "picture-smooth");
});

test("an order set on a shown look", async ({ browser }) => {
  test.slow();
  // `order` ignored in `set`, then a sort made once: when the look is made, or first drawn.
  for (const fault of ["set-order", "sorted-made", "sorted-drawn"]) {
    await fails(browser, fault, "reorder", "picture-reorder");
  }
  // Only the `set` of a picture: it has its own path in a renderer.
  await fails(browser, "picture-set-order", "picture-reorder");
});

test("a drawn picture that keeps its computed size", async ({ browser }) => {
  // `size-set` calls `set` before the pictures load: it passes.
  await fails(browser, "picture-late-size", "picture-late-size", "picture-late-frame");
});

test("a drawn picture that keeps its frame", async ({ browser }) => {
  await fails(browser, "picture-late-frame", "picture-late-frame");
});

test("a drawn picture that keeps its opacity", async ({ browser }) => {
  await fails(browser, "picture-late-opacity", "picture-late-opacity");
});

test("a drawn picture that keeps its tint", async ({ browser }) => {
  await fails(browser, "picture-late-tint", "picture-late-tint");
});

test("a drawn box that keeps its size", async ({ browser }) => {
  await fails(browser, "box-late-size", "box-late-size");
});

test("a drawn box that keeps its colour", async ({ browser }) => {
  // `reused` already sets a new colour on a drawn box.
  await fails(browser, "box-late-color", "reused", "box-late-color");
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
