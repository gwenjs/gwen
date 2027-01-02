import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, ViteDevServer } from "vite";
import type { GwenTransformPipelineApi } from "../pipeline/transform-pipeline.js";
import { appliedLineOf, notAppliedLineOf } from "../hmr/applied.js";
import { withoutDropped } from "../hmr/dropped-file.js";
import { followEarlySaves, noteRead } from "../hmr/early-save.js";
import { bindPlaces } from "../hmr/places.js";
import { dropRepeatedSaves } from "../hmr/repeated-save.js";
import { bindServerDisposal } from "../hmr/server.js";
import { watchWasm } from "../hmr/wasm.js";
import { NOW, type Swap } from "../load-state.js";
import { hmrAccept } from "../transforms/hmr-accept.js";
import type { GwenViteOptions } from "../types.js";
import { gameRoot } from "../game-root.js";

function serveOnly(command: "serve" | "build"): boolean {
  return command === "serve";
}

function underDir(root: string, id: string, dir: string): boolean {
  const bare = (id.split("?")[0] ?? id).split("\\").join("/");
  const base = resolve(root, dir).split("\\").join("/");
  return bare === base || bare.startsWith(`${base}/`);
}

function excluded(id: string, root: string, options: GwenViteOptions): boolean {
  const actors = options.actors;
  if (actors !== undefined && actors.hmr === false) {
    if (underDir(root, id, actors.dir ?? "src/actors")) return true;
  }
  const plugins = options.localPlugins;
  if (plugins !== undefined && plugins !== false && plugins.hmr === false) {
    if (underDir(root, id, plugins.dir ?? "src/plugins")) return true;
  }
  const modules = options.localModules;
  if (modules !== undefined && modules !== false && modules.hmr === false) {
    if (underDir(root, id, modules.dir ?? "src/modules")) return true;
  }
  return false;
}

function runtimeFile(): string | undefined {
  const here = fileURLToPath(import.meta.url);
  const folder = dirname(here);
  const candidates = here.endsWith(".ts")
    ? [resolve(folder, "../hmr/runtime.ts"), resolve(folder, "../../dist/hmr/runtime.js")]
    : [resolve(folder, "./hmr/runtime.js"), resolve(folder, "../hmr/runtime.js")];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

const FIRST_ID = "virtual:gwen/hmr-first";

/**
 * The first import of the dev entry: it hears a file that throws before the entry body runs.
 * The built runtime has no `import.meta.hot`: this module gives it one.
 */
function firstModule(base: string): string {
  const watch = `watchFileReads(import.meta.hot, ${JSON.stringify(base)})`;
  return [
    'import { watchFileReads } from "virtual:gwen/hmr";',
    `export const entryRuns = import.meta.hot ? ${watch} : () => {};`,
  ].join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function reportText(
  payload: unknown,
): { readonly level: "info" | "warn"; readonly text: string } | null {
  if (!isRecord(payload)) return null;
  const applied = payload.applied;
  if (isRecord(applied)) {
    const text = appliedLineOf(applied);
    return text === null ? null : { level: "info", text };
  }
  const notApplied = payload.notApplied;
  if (isRecord(notApplied)) {
    const text = notAppliedLineOf(notApplied);
    return text === null ? null : { level: "info", text };
  }
  const code = payload.code;
  if (typeof code !== "string") return null;
  const file = payload.file;
  const reason = payload.reason;
  const where = typeof file === "string" ? file : "";
  const why = typeof reason === "string" ? reason : "";
  return { level: "warn", text: `[GWEN HMR] full reload — ${why} (${where}) (${code})` };
}

function bindReport(server: ViteDevServer, onNotApplied: () => void): void {
  server.ws.on("gwen:hmr-report", (payload) => {
    if (isRecord(payload) && isRecord(payload.notApplied)) onNotApplied();
    const line = reportText(payload);
    if (line === null) return;
    if (line.level === "info") server.config.logger.info(line.text);
    else server.config.logger.warn(line.text);
  });
}

/** What `gwen()` knows and `gwenVitePlugin()` does not: the resolved core variant. */
export interface HmrServerSources {
  variant(): string | undefined;
  readonly swap?: Swap;
}

export function gwenHmrPlugin(
  api: GwenTransformPipelineApi,
  options: GwenViteOptions = {},
  sources: HmrServerSources = { variant: () => undefined },
): Plugin {
  let command: "serve" | "build" = "build";
  let root = "";
  let base = "/";
  let registered = false;
  /** A page said a file is not applied: it now needs to know what each save changed. */
  let watchSaves = false;
  return {
    name: "gwen:hmr",
    configResolved(config) {
      command = config.command;
      root = gameRoot(config);
      base = config.base;
      if (!serveOnly(config.command) || registered) return;
      registered = true;
      api.register(hmrAccept({ root, skip: (id) => excluded(id, root, options) }));
    },
    config: {
      order: "post",
      handler(config) {
        const hmr = config.server?.hmr;
        if (typeof hmr !== "object" || hmr.overlay !== false) return null;
        return { define: { __GWEN_PAGE_ERRORS__: "false" } };
      },
    },
    resolveId(id) {
      if (command !== "serve") return;
      if (id === "virtual:gwen/hmr") return runtimeFile();
      return id === FIRST_ID ? `\0${FIRST_ID}` : undefined;
    },
    load: {
      order: "pre",
      handler(id) {
        if (id === `\0${FIRST_ID}`) return firstModule(base);
        // Before Vite reads the file: it notes the save time of what will be served (#2309).
        noteRead(this.environment, id);
        return undefined;
      },
    },
    // What was saved: the update of Vite can name an importer of it. `pre`: before another plugin
    // changes the modules of the save.
    hotUpdate: {
      order: "pre",
      handler({ modules, timestamp, type }) {
        if (watchSaves) {
          const urls = modules.map((module) => module.url);
          const data = { timestamp, urls };
          this.environment.hot.send({ type: "custom", event: "gwen:saved", data });
        }
        return this.environment.name === "client" ? withoutDropped(type, modules) : undefined;
      },
    },
    async configureServer(server) {
      bindReport(server, () => {
        watchSaves = true;
      });
      bindPlaces(server);
      const variant = sources.variant();
      if (variant === undefined) return;
      // The server may close while the binary is resolving: release the late watch at once.
      let stop: (() => void) | undefined;
      let closed = false;
      // First: what `followEarlySaves` tells goes through it too.
      dropRepeatedSaves(server);
      bindServerDisposal(server, (disposer) => {
        disposer.add(followEarlySaves(server));
        disposer.add(() => {
          closed = true;
          stop?.();
        });
      });
      // The watch asks for a file, and Vite then runs `buildStart`: not before the swap.
      let watching: Promise<void> | undefined;
      (sources.swap ?? NOW).take(() => {
        watching = watchWasm(server, variant).then((off) => {
          if (closed) off();
          else stop = off;
        });
      });
      await watching;
    },
  };
}
