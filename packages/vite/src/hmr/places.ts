/** The place of a stack of the page in the sources of the author. Dev server only. */
import { readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { dirname, join } from "node:path";
import type { ViteDevServer } from "vite";
import { framesOf, isRecord } from "./applied.js";
import { shownPath, underDir } from "./server.js";

type Place = { readonly file: string; readonly line: number };

function packageName(folder: string): string {
  try {
    const manifest: unknown = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    return isRecord(manifest) ? String(manifest.name) : "";
  } catch {
    return dirname(folder) === folder ? "" : packageName(dirname(folder));
  }
}

/** Not a dependency, and not a GWEN package linked from a workspace. */
function isAuthor(file: string, root: string): boolean {
  if (file.split("\\").join("/").includes("/node_modules/")) return false;
  return underDir(root, file) || !packageName(dirname(file)).startsWith("@gwenjs/");
}

/** The first frame of `stack` that a module of the graph maps to a source of the author. */
async function placeOf(server: ViteDevServer, stack: string): Promise<Place | null> {
  const { base, root } = server.config;
  for (const { url, line, column } of framesOf(stack)) {
    const { pathname, search } = new URL(url);
    const path = pathname.startsWith(base) ? pathname.slice(base.length - 1) : pathname;
    const client = server.environments.client;
    const module = await client.moduleGraph.getModuleByUrl(path + search);
    const file = module?.file;
    if (!module || !file || !isAuthor(file, root)) continue;
    // A save of an import drops the transform of a module the page still runs.
    const result = module.transformResult ?? (await client.transformRequest(module.url));
    const map = result?.map;
    if (!map || !("sources" in map) || map.mappings === "") continue;
    const traced = new SourceMap({
      file: "",
      version: 3,
      sources: map.sources.map(String),
      sourcesContent: [],
      names: map.names,
      mappings: map.mappings,
      sourceRoot: "",
    });
    const entry = traced.findEntry(line - 1, column - 1);
    if (!("originalLine" in entry)) continue;
    return { file: shownPath(root, file), line: Number(entry.originalLine) + 1 };
  }
  return null;
}

/** Answer `gwen:error-stack` with `gwen:error-place`, to the page that asked only. */
export function bindPlaces(server: ViteDevServer): void {
  server.ws.on("gwen:error-stack", (payload: unknown, client) => {
    if (!isRecord(payload)) return;
    const { id, stack } = payload;
    if (typeof id !== "number" || typeof stack !== "string") return;
    void placeOf(server, stack)
      .catch(() => null)
      .then((place) => client.send("gwen:error-place", { id, place }));
  });
}
