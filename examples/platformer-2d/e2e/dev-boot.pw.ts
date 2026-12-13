import { expect, test } from "@playwright/test";
import { openDevExample, snap, waitForRunning } from "./probe";

// `vite dev` serves the workspace packages from their real paths, with `engine.debug` on (the
// harness passes `gwen({ debug: true })` to the dev command only).

test("the example reaches running under vite dev", async ({ page }) => {
  await openDevExample(page);
  await waitForRunning(page);
  expect((await snap(page))?.state).toBe("running");
});

test("hasPhaseMs is true under vite dev with debug on", async ({ page }) => {
  await openDevExample(page);
  await waitForRunning(page);
  const shot = await snap(page);
  expect(shot?.hasPhaseMs).toBe(true);
});
