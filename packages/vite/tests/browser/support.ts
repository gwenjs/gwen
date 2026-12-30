import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer as listenOn } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import {
  build,
  createLogger,
  createServer,
  preview,
  type HotPayload,
  type Plugin,
  type PreviewServer,
  type ViteDevServer,
} from "vite";
import { gwen } from "@gwenjs/vite";

const RUNS = fileURLToPath(new URL("../../.hmr-run", import.meta.url));
const FIXTURE = fileURLToPath(new URL("../fixtures/app-hmr", import.meta.url));
const ZONE_FIXTURE = fileURLToPath(new URL("../fixtures/zone-hmr-app", import.meta.url));
const STORE_FIXTURE = fileURLToPath(new URL("../fixtures/store-hmr-app", import.meta.url));
const SAVE_FIXTURE = fileURLToPath(new URL("../fixtures/save-storage-app", import.meta.url));
const SAVE_GAME_FIXTURE = fileURLToPath(new URL("../fixtures/save-game-app", import.meta.url));
const OVERLAY_FIXTURE = fileURLToPath(new URL("../fixtures/collider-overlay-app", import.meta.url));
const SCENE_DEFAULT_FIXTURE = fileURLToPath(
  new URL("../fixtures/scene-default-app", import.meta.url),
);
const SCREEN_RATE_FIXTURE = fileURLToPath(new URL("../fixtures/screen-rate-app", import.meta.url));
const PICTURES_FIXTURE = fileURLToPath(new URL("../fixtures/pictures-app", import.meta.url));
const PAGE_SIZE_FIXTURE = fileURLToPath(new URL("../fixtures/page-size-app", import.meta.url));
const HOST_SIZE_FIXTURE = fileURLToPath(new URL("../fixtures/host-size-app", import.meta.url));
const CONTRACT_FIXTURE = fileURLToPath(new URL("../fixtures/contract-entry/app", import.meta.url));
const CAMERA_CORE = fileURLToPath(new URL("../../../camera-core", import.meta.url));
const RENDERER_CORE = fileURLToPath(new URL("../../../renderer-core", import.meta.url));
const LINKED = fileURLToPath(new URL("../fixtures/app-hmr-linked-plugin", import.meta.url));

const FIXTURES = {
  "app-hmr": FIXTURE,
  "zone-hmr-app": ZONE_FIXTURE,
  "store-hmr-app": STORE_FIXTURE,
  "save-storage-app": SAVE_FIXTURE,
  "save-game-app": SAVE_GAME_FIXTURE,
  "collider-overlay-app": OVERLAY_FIXTURE,
  "scene-default-app": SCENE_DEFAULT_FIXTURE,
  "screen-rate-app": SCREEN_RATE_FIXTURE,
  "contract-entry": CONTRACT_FIXTURE,
  "pictures-app": PICTURES_FIXTURE,
  "page-size-app": PAGE_SIZE_FIXTURE,
  "host-size-app": HOST_SIZE_FIXTURE,
};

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
  // The fixture link points at the real package. Copy it into the run and link the copy,
  // so an edit never touches the fixture. realpath stays outside node_modules: Vite treats it as source.
  const copy = join(root, "linked-plugin");
  cpSync(LINKED, copy, { recursive: true, filter: (from) => !from.includes("node_modules") });
  const link = join(target, "@gwenjs", "fixture-app-hmr-linked-plugin");
  // unlink, not rm: the path is a symlink to a directory, and rm follows it.
  unlinkSync(link);
  symlinkSync(copy, link);
}

/** A plain JavaScript package under node_modules, the shape npm installs and Vite pre-bundles. */
function installPrebundled(root: string): void {
  const dir = join(root, "node_modules", "fixture-prebundled-plugin");
  mkdirSync(dir);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "fixture-prebundled-plugin",
      type: "module",
      exports: { ".": "./index.js", "./module": "./module.js" },
    }),
  );
  writeFileSync(
    join(dir, "index.js"),
    'import { definePlugin } from "@gwenjs/kit/plugin";\nexport const PrebundledPlugin = definePlugin(() => ({ name: "hmr:prebundled", setup() { globalThis.__prebundledVersion = "v1"; } }));\n',
  );
  writeFileSync(
    join(dir, "module.js"),
    'import { defineGwenModule } from "@gwenjs/kit/module";\nexport default defineGwenModule({ meta: { name: "fixture-prebundled-plugin" }, setup(_o, gwen) { gwen.addPlugin({ src: "fixture-prebundled-plugin", export: "PrebundledPlugin" }); } });\n',
  );
}

/** A package of the run: a folder to copy, under the name the app imports. */
export interface RunPackage {
  readonly name: string;
  readonly from: string;
  /** The copy sits beside `node_modules` and a link names it, as a workspace package does. */
  readonly linked?: boolean;
}

function installPackage(root: string, { name, from, linked }: RunPackage): void {
  const installed = join(root, "node_modules", name);
  if (linked !== true) {
    cpSync(from, installed, { recursive: true });
    return;
  }
  const folder = join(root, "linked", name);
  cpSync(from, folder, { recursive: true });
  symlinkSync(folder, installed);
}

function payloadKind(payload: HotPayload): string {
  if (payload.type !== "custom") return payload.type;
  return `custom:${payload.event}`;
}

/** Records `server.ws.send` kinds. `configureServer` runs again after `server.restart()`, so the new socket is recorded too. */
function recordSends(sent: string[]): Plugin {
  return {
    name: "gwen-hmr-e2e-wire",
    configureServer(server) {
      const send = server.ws.send.bind(server.ws);
      server.ws.send = (payload: HotPayload) => {
        sent.push(payloadKind(payload));
        send(payload);
      };
    },
  };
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
  var __actorVersion: string | undefined;
  var __sceneEnter: string | undefined;
  var __markerByTag: Record<string, string> | undefined;
  var __markerTagById: Record<string, string> | undefined;
  var __markerRuns: number | undefined;
  var __extraId: string | undefined;
  var __extraRuns: number | undefined;
  var __layoutVersion: string | undefined;
  var __levelEnter: string | undefined;
  var __entered: string[] | undefined;
  var __pluginLog: string[] | undefined;
  var __linkedVersion: string | undefined;
  var __prebundledVersion: string | undefined;
  var __shared: string | undefined;
  var __engineIdentity: boolean | undefined;

  interface Window {
    __hmrProbe?: { snapshot(): Probe };
    __mark?: string;
    __go?: () => void;
    __goMenu?: () => void;
  }
}

export interface App {
  readonly root: string;
  readonly url: string;
  /** Kinds of `server.ws.send` payloads, in order: `custom:<event>` or the payload type. */
  readonly sent: readonly string[];
  /** Lines the dev server printed (the terminal). */
  readonly terminal: readonly string[];
  edit(file: string, change: (text: string) => string): void;
  close(): Promise<void>;
}

export interface AppOptions {
  /** The app to copy. Default `app-hmr`. The others link the `node_modules` of `app-hmr` too. */
  readonly fixture?: keyof typeof FIXTURES;
  /** Replaces the module list of the copied `gwen.config.ts` with the `<pkg>/module` of each package, e.g. `["@gwenjs/physics2d"]`. */
  readonly modules?: readonly string[];
  /** By package of `modules`: the listed module is called with these options. */
  readonly moduleOptions?: Readonly<Record<string, object>>;
  /** Sets the `plugins` of a `gwen.config.ts` that has none. */
  readonly plugins?: readonly { readonly src: string; readonly export: string }[];
  /** Installs `fixture-prebundled-plugin` before listen and pre-bundles it. */
  readonly prebundled?: boolean;
  /** Packages installed in the app, or linked into it, before it starts. */
  readonly packages?: readonly RunPackage[];
  /** Files written over the copied app before it starts, by path from its root. */
  readonly files?: Readonly<Record<string, string>>;
  /** Files of the fixture that the copied app does not have, by path from its root. */
  readonly without?: readonly string[];
  /** Builds the app and serves the build in place of the dev server: `sent` and `terminal` stay empty. */
  readonly built?: boolean;
  /** The Vite `base`, which `url` ends with. Default `/`. */
  readonly base?: string;
  /** The HTML input of a build, from the app root. Default `index.html`. */
  readonly input?: string;
  /** Plugins of the app config, after those of `gwen()`. */
  readonly extraPlugins?: readonly Plugin[];
}

/** A production build of the app at `root`, served on `port`. Returns what stops the server. */
async function serveBuild(
  root: string,
  port: number,
  { base = "/", input, extraPlugins = [] }: AppOptions,
): Promise<() => Promise<void>> {
  // Vite sets NODE_ENV for a build and for a preview: the next dev server of this process must not
  // inherit it.
  const mode = process.env["NODE_ENV"];
  let served: PreviewServer;
  try {
    await build({
      root,
      base,
      configFile: false,
      logLevel: "silent",
      plugins: [...gwen({ root }), ...extraPlugins],
      ...(input === undefined ? {} : { build: { rolldownOptions: { input: join(root, input) } } }),
    });
    served = await preview({
      root,
      base,
      configFile: false,
      logLevel: "silent",
      preview: { host: "127.0.0.1", port, strictPort: true },
    });
  } finally {
    if (mode === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = mode;
  }
  return () => served.close();
}

/**
 * Copies the fixture under `packages/vite/.hmr-run` (inside the workspace, so `fs.allow` holds),
 * links its `node_modules`, and starts a dev server.
 */
export async function openApp(options: AppOptions = {}): Promise<App> {
  // Not under `test-results`: Vite ignores that folder, so no edit would ever be seen.
  mkdirSync(RUNS, { recursive: true });
  const root = mkdtempSync(join(RUNS, "app-"));
  let stop: (() => Promise<void>) | undefined;
  try {
    cpSync(FIXTURES[options.fixture ?? "app-hmr"], root, {
      recursive: true,
      filter: (from) => !from.includes("node_modules"),
    });
    for (const file of options.without ?? []) rmSync(join(root, file));
    linkModules(root);
    // `app-hmr` does not depend on them, so it has no link to copy.
    symlinkSync(RENDERER_CORE, join(root, "node_modules", "@gwenjs", "renderer-core"));
    symlinkSync(CAMERA_CORE, join(root, "node_modules", "@gwenjs", "camera-core"));
    if (options.modules !== undefined) {
      const config = join(root, "gwen.config.ts");
      // Each name is the package of a module: the config imports its `<pkg>/module` and lists it.
      const imports = options.modules.map(
        (name, index) => `import module${index} from ${JSON.stringify(`${name}/module`)};\n`,
      );
      const listed = options.modules
        .map((name, index) => {
          const call = options.moduleOptions?.[name];
          return call === undefined ? `module${index}` : `module${index}(${JSON.stringify(call)})`;
        })
        .join(", ");
      writeFileSync(
        config,
        imports.join("") +
          readFileSync(config, "utf8").replace("mainScene:", `modules: [${listed}], mainScene:`),
      );
    }
    if (options.plugins !== undefined) {
      const config = join(root, "gwen.config.ts");
      const listed = `plugins: ${JSON.stringify(options.plugins)}, mainScene:`;
      writeFileSync(config, readFileSync(config, "utf8").replace("mainScene:", listed));
    }
    if (options.prebundled === true) installPrebundled(root);
    for (const each of options.packages ?? []) installPackage(root, each);
    for (const [file, text] of Object.entries(options.files ?? {})) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    const port = await freePort();
    const sent: string[] = [];
    const terminal: string[] = [];
    const customLogger = createLogger("info");
    for (const level of ["info", "warn"] as const) {
      customLogger[level] = (message) => {
        terminal.push(message);
      };
    }
    if (options.built === true) {
      stop = await serveBuild(root, port, options);
    } else {
      // Vite 8 turns `server.forwardConsole` on by itself when it detects an AI agent.
      // A down socket then re-forwards `console.error` and the log floods. CI has no agent,
      // so the flag is set here and a local run under an agent behaves like CI.
      // Workspace links: pre-bundle `@gwenjs/app` or its `node:fs` helper reaches the page,
      // and pre-bundle a physics package or auto-imports inject it into `physics-core` (F1, F2).
      const physics = (options.modules ?? []).filter((name) => name.startsWith("@gwenjs/physics"));
      const started: ViteDevServer = await createServer({
        root,
        base: options.base ?? "/",
        configFile: false,
        customLogger,
        clearScreen: false,
        plugins: [...gwen({ root }), ...(options.extraPlugins ?? []), recordSends(sent)],
        cacheDir: join(root, "node_modules", ".vite"),
        optimizeDeps: {
          include: [
            "@gwenjs/app",
            ...physics,
            ...(options.prebundled === true ? ["fixture-prebundled-plugin"] : []),
          ],
        },
        server: { host: "127.0.0.1", port, strictPort: true, forwardConsole: false },
      });
      stop = () => started.close();
      await started.listen();
    }
    const running = stop;
    let closed = false;
    return {
      root,
      url: `http://127.0.0.1:${port}${options.base ?? "/"}`,
      sent,
      terminal,
      // chokidar (3.6, Vite 8.4.4) drops a second `change` of one path within 50 ms on Linux:
      // a test must not save one path twice in that time.
      edit(file, change) {
        const path = resolve(root, file);
        writeFileSync(path, change(readFileSync(path, "utf8")));
      },
      async close() {
        if (closed) return;
        closed = true;
        try {
          await running();
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    try {
      await stop?.();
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

/** A reload destroys the context mid-read. Callers poll, so a 0 here means "try again". */
async function duringReload<T>(page: Page, read: () => T, fallback: T): Promise<T> {
  try {
    return await page.evaluate(read);
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes("Execution context was destroyed")) {
      return fallback;
    }
    throw error;
  }
}

export const loads = (page: Page): Promise<number> =>
  duringReload(page, () => Number(sessionStorage.getItem("gwen:test-loads") ?? "0"), 0);

export const frameCount = (page: Page): Promise<number> =>
  duringReload(page, () => window.__hmrProbe?.snapshot().frameCount ?? 0, 0);

export async function waitFrames(page: Page, atLeast = 3): Promise<void> {
  await expect.poll(() => frameCount(page)).toBeGreaterThan(atLeast);
}

export function consoleLines(page: Page): string[] {
  const lines: string[] = [];
  page.on("console", (message) => lines.push(message.text()));
  return lines;
}
