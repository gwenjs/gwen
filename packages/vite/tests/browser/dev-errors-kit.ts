/** Shared by `dev-errors-a.pw.ts` and `dev-errors-b.pw.ts`: a real app, saves and the messages. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { countLoads, openApp, waitFrames, type App, type AppOptions } from "./support";

declare global {
  interface Window {
    __say?: (event: { code: string; source?: string; message: string }) => void;
    __stop?: () => void;
    __levelWrong?: "factory" | "enter" | undefined;
    __editor?: string;
    /** A move of the navigator, over once the promise settles: "ok", the refusal or the error. */
    __move?: (
      verb: "replace" | "push" | "close",
      name: string,
      params?: Readonly<Record<string, unknown>>,
    ) => Promise<string>;
    /** A `replace` whose promise the game does not read: a failure ends as a rejection. */
    __ask?: (name: string, params?: Readonly<Record<string, unknown>>) => void;
  }
}

const apps: App[] = [];

export async function closeApps(): Promise<void> {
  for (const app of apps.splice(0)) await app.close();
}

export async function open(options: AppOptions = {}): Promise<App> {
  const app = await openApp(options);
  apps.push(app);
  return app;
}

/** A running game, its loads counted. */
export async function boot(page: Page, options: AppOptions = {}): Promise<App> {
  const app = await open(options);
  await countLoads(page);
  await page.goto(app.url);
  await waitFrames(page);
  return app;
}

export const alerts = (page: Page) => page.getByRole("alert");

/** Save `file` with `text`, after the 50 ms in which the watcher of Vite drops a second change. */
export async function save(app: App, file: string, text: string): Promise<void> {
  await new Promise((done) => setTimeout(done, 50));
  app.edit(file, () => text);
}

/** `file:line` of the line of `needle` in the source of `file`. */
export function placeOf(app: App, file: string, needle: string): string {
  const lines = readFileSync(join(app.root, file), "utf8").split("\n");
  return `${file}:${lines.findIndex((line) => line.includes(needle)) + 1}`;
}

/** Types and blank lines before a throw: the served line is then not the source line. */
export const PAD = "type Unused = {\n  a: number;\n  b: string;\n};\n\n\n\n\n";

/** What a package does: ask for a message on the page. */
export const say = (event: string): string =>
  `useEngine().errors.emit({ level: "warning", code: "PACK:X", showOnPage: true, ${event} });`;

/** A scene whose factory does `body`, after the lines of `head`. */
export const scene = (name: string, body: string, head = ""): string =>
  `import { useEngine } from "@gwenjs/core";
import { defineScene, onEnter } from "@gwenjs/core/scene";
${head}
export const ${name} = defineScene("${name}", () => {
  ${body}
});
`;

/** A plugin of the app: an emit from no scope, the stop of the engine and the moves of a scene. */
export const PROBE_FILE = {
  "src/plugins/dev-errors-probe.ts": `
import { useEngine } from "@gwenjs/core";
import { definePlugin } from "@gwenjs/kit/plugin";

export default definePlugin(() => ({
  name: "dev-errors:probe",
  setup() {
    const engine = useEngine();
    window.__say = (event) => engine.errors.emit({ level: "warning", showOnPage: true, ...event });
    window.__stop = () => void engine.stop();
    window.__move = (verb, name, params) =>
      engine.inject("scenes")[verb](name, params)
        .then((result) => (result.ok ? "ok" : result.reason), String);
    window.__ask = (name, params) => void engine.inject("scenes").replace(name, params);
  },
}));
`,
};
