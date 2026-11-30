import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer as listenOn } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { createLogger, createServer, type ViteDevServer } from "vite";
import { gwen } from "@gwenjs/vite";

const RUNS = fileURLToPath(new URL("../../.hmr-run", import.meta.url));
const FIXTURE = fileURLToPath(new URL("../fixtures/app-hmr", import.meta.url));

/** A real `node_modules` of links to the workspace packages the app resolves. */
function linkModules(root: string): void {
  const source = join(FIXTURE, "node_modules");
  const target = join(root, "node_modules");
  mkdirSync(target);
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (!entry.name.startsWith("@")) {
      symlinkSync(join(source, entry.name), join(target, entry.name));
      continue;
    }
    mkdirSync(join(target, entry.name));
    for (const inner of readdirSync(join(source, entry.name))) {
      symlinkSync(join(source, entry.name, inner), join(target, entry.name, inner));
    }
  }
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = listenOn();
    probe.on("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (typeof address !== "object" || address === null) {
        probe.close(() => fail(new Error("free port probe returned no address")));
        return;
      }
      const port = address.port;
      probe.close(() => done(port));
    });
  });
}

export interface Probe {
  state: string;
  scene: string | null;
  entityCount: number;
  frameCount: number;
}

declare global {
  var __systemVersion: string | undefined;
  var __score0: number | undefined;
  var __markerId: string | undefined;

  interface Window {
    __hmrProbe?: { snapshot(): Probe };
    __mark?: string;
  }
}

export interface App {
  readonly root: string;
  readonly url: string;
  /** Lines the dev server printed (the terminal). */
  readonly terminal: readonly string[];
  edit(file: string, change: (text: string) => string): void;
  close(): Promise<void>;
}

/**
 * Copies the fixture under `packages/vite/.hmr-run` (inside the workspace, so `fs.allow` holds),
 * links its `node_modules`, and starts a dev server.
 */
export async function openApp(): Promise<App> {
  // Not under `test-results`: Vite ignores that folder, so no edit would ever be seen.
  mkdirSync(RUNS, { recursive: true });
  const root = mkdtempSync(join(RUNS, "app-"));
  let server: ViteDevServer | undefined;
  try {
    cpSync(FIXTURE, root, { recursive: true, filter: (from) => !from.includes("node_modules") });
    linkModules(root);
    const port = await freePort();
    const terminal: string[] = [];
    const customLogger = createLogger("info");
    for (const level of ["info", "warn"] as const) {
      customLogger[level] = (message) => {
        terminal.push(message);
      };
    }
    // Vite 8 turns `server.forwardConsole` on by itself when it detects an AI agent.
    // A down socket then re-forwards `console.error` and the log floods. CI has no agent,
    // so the flag is set here and a local run under an agent behaves like CI.
    const started: ViteDevServer = await createServer({
      root,
      configFile: false,
      customLogger,
      clearScreen: false,
      plugins: gwen(),
      optimizeDeps: { include: ["@gwenjs/app"] },
      server: { host: "127.0.0.1", port, strictPort: true, forwardConsole: false },
    });
    server = started;
    await started.listen();
    return {
      root,
      url: `http://127.0.0.1:${port}/`,
      terminal,
      edit(file, change) {
        const path = resolve(root, file);
        writeFileSync(path, change(readFileSync(path, "utf8")));
      },
      async close() {
        try {
          await started.close();
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    try {
      await server?.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    throw error;
  }
}

/** Counts real document loads in the page: a reload resets every window global, not this counter. */
export async function countLoads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const key = "gwen:test-loads";
    sessionStorage.setItem(key, String(Number(sessionStorage.getItem(key) ?? "0") + 1));
  });
}

export const loads = (page: Page): Promise<number> =>
  page.evaluate(() => Number(sessionStorage.getItem("gwen:test-loads") ?? "0"));

export async function waitFrames(page: Page, atLeast = 3): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.__hmrProbe?.snapshot().frameCount ?? 0))
    .toBeGreaterThan(atLeast);
}

export const read = (page: Page, key: string): Promise<unknown> =>
  page.evaluate((name): unknown => Reflect.get(globalThis, name), key);

export function consoleLines(page: Page): string[] {
  const lines: string[] = [];
  page.on("console", (message) => lines.push(message.text()));
  return lines;
}
