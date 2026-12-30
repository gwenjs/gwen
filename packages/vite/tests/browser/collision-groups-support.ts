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
        /** Link game only: what each of its two link files exports, to see an edit arrive. */
        versions?: string[];
        /** Link game only: makes each pair, a floor and a body on it, in this column. */
        dropPairs?(column: number): void;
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

/** A file of a link game: its version and its `linkGroups` calls on groups of kits `A` and `B`. */
export const linkFile = (
  physics: "physics2d" | "physics3d",
  kit: string,
  version: string,
  ...pairs: string[]
): string => `
import { linkGroups } from "@gwenjs/${physics}";
import { Kit as A } from "${kit}-a";
import { Kit as B } from "${kit}-b";

export const version = "${version}";
${pairs.map((pair) => `linkGroups(${pair});\n`).join("")}`;

/** What an edit leaves of a {@link linkFile} once its last call is gone: not even the word. */
export const noCall = (version: string): string => `export const version = "${version}";\n`;

/** Link game only: makes each pair of the game in this column. */
export const dropPairs = (page: Page, column: number): Promise<void> =>
  page.evaluate((of) => globalThis.__groups?.dropPairs?.(of), column);

/** Link game only: waits for the edit that gave this version to a link file. */
export async function arrived(page: Page, version: string): Promise<void> {
  await page.waitForFunction((of) => globalThis.__groups?.versions?.includes(of), version);
}
