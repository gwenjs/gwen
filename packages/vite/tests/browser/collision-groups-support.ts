/** What the 2D and the 3D tests of collision groups share: the page of a game and a fall. */
import type { Page } from "@playwright/test";
import { openApp, type App, type AppOptions } from "./support";

declare global {
  /** What a game of these tests gives its page. */
  var __groups:
    | {
        /** Fixed steps since the page load. */
        steps(): number;
        /** The y of each falling body, in the order it was made. */
        heights(): number[];
        /** Crate game only: makes a crate at this y. */
        drop?(y: number): void;
        /** Crate game only: the groups of its table. */
        table?: string[];
      }
    | undefined;
}

/** Two seconds of game. Every fall of these tests takes less. */
const FALL_STEPS = 120;

let app: App | undefined;

/** Closes the app of the last {@link open}. */
export async function close(): Promise<void> {
  await app?.close();
  app = undefined;
}

export async function open(page: Page, game: AppOptions): Promise<App> {
  const opened = await openApp({ fixture: "collider-overlay-app", ...game });
  app = opened;
  await page.goto(opened.url);
  // `waitForFunction` outlives the one reload Vite may do when it finds a package.
  await page.waitForFunction(() => (globalThis.__groups?.steps() ?? 0) > 0);
  return opened;
}

/** Waits the steps of a fall, then reads where the bodies are. */
export async function fallen(page: Page): Promise<number[]> {
  const until = await page.evaluate(
    (steps) => (globalThis.__groups?.steps() ?? 0) + steps,
    FALL_STEPS,
  );
  await page.waitForFunction((last) => (globalThis.__groups?.steps() ?? 0) >= last, until);
  return page.evaluate(() => globalThis.__groups?.heights() ?? []);
}

/** Crate game only: makes a crate at this y. */
export const drop = (page: Page, y: number): Promise<void> =>
  page.evaluate((from) => globalThis.__groups?.drop?.(from), y);
