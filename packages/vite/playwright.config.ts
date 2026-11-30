import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end HMR: a real Vite dev server and a real browser.
 * Files are named `*.pw.ts` so Vitest never collects them. Run `pnpm test:browser`.
 */
export default defineConfig({
  testDir: "tests/browser",
  testMatch: "**/*.pw.ts",
  retries: 0,
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
