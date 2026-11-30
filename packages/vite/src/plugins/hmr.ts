import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, ViteDevServer } from "vite";
import type { GwenTransformPipelineApi } from "../pipeline/transform-pipeline.js";
import { bindServerDisposal } from "../hmr/server.js";
import { watchWasm } from "../hmr/wasm.js";
import { hmrAccept } from "../transforms/hmr-accept.js";
import type { GwenViteOptions } from "../types.js";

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function reportText(
  payload: unknown,
): { readonly level: "info" | "warn"; readonly text: string } | null {
  if (!isRecord(payload)) return null;
  const applied: unknown = Reflect.get(payload, "applied");
  if (isRecord(applied)) {
    const name: unknown = Reflect.get(applied, "name");
    if (typeof name !== "string") return null;
    const kind: unknown = Reflect.get(applied, "kind");
    const count: unknown = Reflect.get(applied, "count");
    return { level: "info", text: `[GWEN HMR] applied ${String(kind)} ${name} (${String(count)})` };
  }
  const code: unknown = Reflect.get(payload, "code");
  if (typeof code !== "string") return null;
  const file: unknown = Reflect.get(payload, "file");
  const reason: unknown = Reflect.get(payload, "reason");
  const where = typeof file === "string" ? file : "";
  const why = typeof reason === "string" ? reason : "";
  return { level: "warn", text: `[GWEN HMR] full reload — ${why} (${where}) (${code})` };
}

function bindReport(server: ViteDevServer): void {
  server.ws.on("gwen:hmr-report", (payload) => {
    const line = reportText(payload);
    if (line === null) return;
    if (line.level === "info") server.config.logger.info(line.text);
    else server.config.logger.warn(line.text);
  });
}

/** What `gwen()` knows and `gwenVitePlugin()` does not: the resolved core variant. */
export interface HmrServerSources {
  variant(): string | undefined;
}

export function gwenHmrPlugin(
  api: GwenTransformPipelineApi,
  options: GwenViteOptions = {},
  sources: HmrServerSources = { variant: () => undefined },
): Plugin {
  let command: "serve" | "build" = "build";
  let root = "";
  let registered = false;
  return {
    name: "gwen:hmr",
    configResolved(config) {
      command = config.command;
      root = config.root;
      if (!serveOnly(config.command) || registered) return;
      registered = true;
      api.register(hmrAccept({ root, skip: (id) => excluded(id, root, options) }));
    },
    resolveId(id) {
      if (id !== "virtual:gwen/hmr") return;
      if (command !== "serve") return;
      return runtimeFile();
    },
    async configureServer(server) {
      bindReport(server);
      const variant = sources.variant();
      if (variant === undefined) return;
      // The server may close while the binary is resolving: release the late watch at once.
      let stop: (() => void) | undefined;
      let closed = false;
      bindServerDisposal(server, (disposer) => {
        disposer.add(() => {
          closed = true;
          stop?.();
        });
      });
      const off = await watchWasm(server, variant);
      if (closed) off();
      else stop = off;
    },
  };
}
