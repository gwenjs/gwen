// Its name puts this file in another Playwright shard than `backdrop-suite.pw.ts`: with both, one
// CI job was close to its 10 minutes. Here: the faults of the map, its parallax and the scenery.
import { expect, test } from "@playwright/test";
import { closeBackdropApp, inWebkit, owner, said } from "./backdrop-support";

test.afterAll(closeBackdropApp);

const pixel = String.raw`at step "(gap|turn)-[\d.]+", the pixel \(\d+, \d+\) is rgb\([\d,]+\)`;
const found = (kind: string, what: string): RegExp =>
  new RegExp(`case "${kind}": ${pixel}, ${what}`);

test("only hides no finding of its kind", async ({ browser }) => {
  test.setTimeout(180_000);
  const all = (await said(browser, { fault: "neighbour" })).split("\n");
  const of = (kind: string): string[] => all.filter((line) => line.startsWith(`case "${kind}": `));
  // The run with every step has lines of the kind, and of another one.
  expect(of("gap")).not.toEqual([]);
  expect(of("map")).not.toEqual([]);
  const gaps = await said(browser, { fault: "neighbour", only: ["gap"] });
  expect(gaps.split("\n")).toEqual(of("gap"));
  // With every step too, a fault of the last kind gives its one line and no other.
  expect((await said(browser, { fault: "follow" })).split("\n")).toEqual([
    owner("moved", "tile 2"),
  ]);
});

test("planted gap faults", async ({ browser }) => {
  test.setTimeout(180_000);
  // Chromium snaps the lines of its canvas: the seams show in WebKit.
  await inWebkit(async (webKit) => {
    expect(await said(webKit, { fault: "unrounded", only: ["gap"] })).toMatch(
      found("gap", "the background inside of the map"),
    );
  });
  expect(await said(browser, { fault: "neighbour", only: ["gap"] })).toMatch(
    found("gap", "a tile that does not touch this place"),
  );
});

test("planted turn faults", async ({ browser }) => {
  test.setTimeout(180_000);
  await inWebkit(async (webKit) => {
    expect(await said(webKit, { fault: "tiled-turn", only: ["turn"] })).toMatch(
      found("turn", "the background inside of the map"),
    );
  });
  // Only the turned steps see a way of the turn that is wrong.
  const way = ["turn-1", "turn-1.5"].map((step) =>
    expect.stringMatching(
      new RegExp(`^case "turn": at step "${step}", .*, the map does not turn with the camera$`),
    ),
  );
  for (const fault of ["upright", "counter-turn"]) {
    const lines = (await said(browser, { fault, only: ["turn"] })).split("\n");
    expect(lines, fault).toEqual(way);
  }
  // A turn around the origin of the world is seen only with a camera far from it.
  const turned = ["turn-1", "turn-1.5"].map((step) =>
    expect.stringMatching(new RegExp(`^case "turn": at step "${step}", `)),
  );
  for (const density of [1, 2]) {
    const run = { fault: "off-pivot", density, only: ["turn"] };
    const lines = (await said(browser, run)).split("\n");
    expect(lines, `off-pivot at density ${density}`).toEqual(turned);
  }
});

test("a part of a tile out of its place has its own text", async ({ browser }) => {
  test.setTimeout(120_000);
  const lines = (await said(browser, { fault: "plain", only: ["gap", "turn"] })).split("\n");
  expect(lines).toEqual(
    ["gap-1.5", "gap-3.7", "gap-0.9", "turn-1", "turn-1.5"].map((step) =>
      expect.stringMatching(
        new RegExp(`at step "${step}", .*, a part of a tile that is not at this place$`),
      ),
    ),
  );
});

const pixelOf = (kind: string, step: string): unknown =>
  expect.stringMatching(
    new RegExp(
      String.raw`^case "${kind}": at step "${step}", the pixel \(\d+, \d+\) is rgb\([\d,]+\)`,
    ),
  );

const noPicture = (kind: string, step: string): string =>
  `case "${kind}": at step "${step}", no picture shows`;

const FAR_STEPS = ["x", "y", "both"].flatMap((axis) => [
  `scenery-${axis}-before`,
  `scenery-${axis}-after`,
]);

test("planted parallax faults", async ({ browser }) => {
  const found = async (fault: string): Promise<string[]> =>
    (await said(browser, { fault, only: ["parallax"] })).split("\n");
  const of = (ends: readonly string[]): unknown[] =>
    ends.map((end) => pixelOf("parallax", `parallax-${end}`));
  expect(await found("no-parallax")).toEqual(of(["1", "2", "world-1", "world-2", "aligned"]));
  // At zoom 1 and density 1 nothing tells this fault from the rule.
  expect(await found("parallax-no-zoom")).toEqual(of(["2", "world-2"]));
});

test("a repeat with an end is seen", async ({ browser }) => {
  // Six steps never show: 5 s for the first one, 1 s for each of the others.
  test.setTimeout(60_000);
  const run = { fault: "repeat-ends", only: ["scenery"] };
  expect((await said(browser, run)).split("\n")).toEqual(
    FAR_STEPS.map((step) => noPicture("scenery", step)),
  );
});

test("an extra repeat is seen", async ({ browser }) => {
  const run = { fault: "repeat-always", only: ["scenery"] };
  expect((await said(browser, run)).split("\n")).toEqual(
    // `both` repeats on the two axes already.
    ["scenery-one", ...FAR_STEPS.slice(0, 4)].map((step) => pixelOf("scenery", step)),
  );
});

test("a cut big map is seen", async ({ browser }) => {
  const run = { fault: "cut", only: ["big"] };
  expect(await said(browser, run)).toBe(noPicture("big", "big-last"));
});

test("planted map faults", async ({ browser }) => {
  test.setTimeout(120_000);
  for (const fault of ["overlap", "neighbour", "off-by-one", "flipped"]) {
    expect(await said(browser, { fault, only: ["map"] }), fault).toMatch(
      /case "map": at step "map-[\d.]+", the pixel/,
    );
  }
  // Nothing else is wrong there: each step reads its holes.
  const holes = (await said(browser, { fault: "filled", only: ["map"] })).split("\n");
  expect(holes).toHaveLength(4);
  for (const hole of holes) expect(hole).toMatch(/the colour of tile 1, in a hole$/);
});
