// Its name puts this file in the Playwright shard of the shortest backdrop job. Here: the faults of
// an early `set` and of two viewports.
import { fileURLToPath } from "node:url";
import { expect, test, type Browser } from "@playwright/test";
import ts from "typescript";
import { check, closeBackdropApp, said, type Run } from "./backdrop-support";

test.afterAll(closeBackdropApp);

const lines = async (browser: Browser, run: Run): Promise<string[]> =>
  (await said(browser, run)).split("\n");

/** The finding of `step` at a pixel of the screenshot. */
const at = (step: string, x: number, y: number): unknown =>
  expect.stringMatching(
    new RegExp(
      String.raw`^case "${step.split("-")[0]}": at step "${step}", the pixel \(${x}, ${y}\) is rgb`,
    ),
  );

test("early set faults", async ({ browser }) => {
  test.setTimeout(180_000);
  const only = ["early"];
  const errors: string[] = [];
  // A blank first screenshot is right here.
  expect(await said(browser, { only, errors })).toBe("");
  expect(errors).toEqual([]);
  // The first place of the picture, then the place of the first `set`.
  expect(await lines(browser, { fault: "set-lost", only })).toEqual([at("early-set", 132, 376)]);
  expect(await lines(browser, { fault: "first-set", only })).toEqual([at("early-set", 532, 376)]);
  expect(await said(browser, { fault: "drawn-early", only })).toBe(
    'case "early": at step "early-set", a backdrop is drawn before its picture is loaded',
  );
});

test("a check that ends early", async ({ browser }) => {
  for (const [fault, said] of [
    // Ends on a finding while the picture is held.
    ["drawn-early", "a backdrop is drawn before its picture is loaded"],
    ["unasked", "the page did not ask for its picture"],
  ] as const) {
    let served: unknown;
    const found = await check(browser, {
      fault,
      only: ["early"],
      // With its route still there, the file would be the picture of the suite, or never come.
      after: async (page) => {
        served = await page.evaluate(
          `fetch("backdrop-late.png", { signal: AbortSignal.timeout(5000) })
            .then((answer) => String(answer.headers.get("content-type")))`,
        );
      },
    });
    expect(
      found.map(({ message }) => message),
      fault,
    ).toEqual([`case "early": at step "early-set", ${said}`]);
    // A string: the page was read.
    expect(served, fault).toEqual(expect.any(String));
    expect(served, fault).not.toBe("image/png");
  }
});

test("two viewport faults", async ({ browser }) => {
  test.setTimeout(180_000);
  const only = ["split"];
  for (const [fault, x, y] of [
    ["first-view", 708, 756],
    ["one-camera", 708, 756],
    ["uncut", 430, 556],
  ] as const) {
    expect(await lines(browser, { fault, only }), fault).toEqual([
      at("split-early", x, y),
      at("split-late", x, y),
    ]);
  }
  expect(await lines(browser, { fault: "views-once", only })).toEqual([at("split-late", 708, 756)]);
});

test("two viewports with no visual get the error of each step", async ({ browser }) => {
  test.setTimeout(90_000);
  expect(await lines(browser, { fault: "no-visual", only: ["split"] })).toEqual(
    ["early", "late"].map(
      (end) =>
        `case "split": at step "split-${end}", the renderer gives an error: Cannot read properties of undefined (reading 'useBox')`,
    ),
  );
});

// No page is opened: the compiler reads the built types, as the test of a renderer does.
test("a Page of Playwright is a BackdropTarget", () => {
  const probe = fileURLToPath(new URL("page-probe.ts", import.meta.url));
  const built = new URL("../../../plugin-conformance/dist/backdrop.js", import.meta.url);
  const source = [
    `import type { Page } from "@playwright/test";`,
    `import type { BackdropTarget } from ${JSON.stringify(fileURLToPath(built))};`,
    "declare const page: Page;",
    "export const target: BackdropTarget = page;",
    `export const routes: readonly (keyof BackdropTarget)[] = ["route", "unroute"];`,
  ].join("\n");
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: ["node"],
  };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (file, version, ...rest) =>
    file === probe ? ts.createSourceFile(file, source, version) : read(file, version, ...rest);
  const exists = host.fileExists.bind(host);
  host.fileExists = (file) => file === probe || exists(file);
  const found = ts.getPreEmitDiagnostics(ts.createProgram([probe], options, host));
  expect(found.map((each) => ts.flattenDiagnosticMessageText(each.messageText, "\n"))).toEqual([]);
});
