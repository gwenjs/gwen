import { existsSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { ViteDevServer } from "vite";
import { ViteErrorCodes } from "../errors.generated.js";
import { wasmFactorySpecifier } from "../entry-gen.js";
import { listen, queueReload, shownPath } from "./server.js";

const WASM_FILE = "gwen_core_bg.wasm";

type WasmServer = Pick<ViteDevServer, "config" | "pluginContainer" | "watcher" | "ws">;

/** Watches the dev core binary and sends one reload when its bytes change. */
export async function watchWasm(server: WasmServer, variant: string): Promise<() => void> {
  // Vite also sends its own `full-reload` for this file.
  // Vite's watcher ignores `node_modules` by default, so an installed core never fires.
  const resolved = await server.pluginContainer
    .resolveId(wasmFactorySpecifier(variant, "dev"))
    .catch(() => null);
  if (resolved === null) return () => {};
  const file = resolve(dirname(resolved.id), WASM_FILE);
  if (!existsSync(file)) return () => {};
  server.watcher.add(file);
  let last = "";
  const off = listen(server, ["change", "add"], (_event, changed) => {
    if (resolve(changed) !== file) return;
    const stat = statSync(file, { throwIfNoEntry: false });
    if (stat === undefined) return;
    const key = `${stat.mtimeMs}:${stat.size}`;
    if (key === last) return;
    last = key;
    queueReload(server, {
      code: ViteErrorCodes.HMR_WASM_REBUILT,
      file: shownPath(server.config.root, file),
      reason: `the ${variant} WASM core was rebuilt (${WASM_FILE}, ${stat.size} bytes)`,
    });
  });
  return () => {
    server.watcher.unwatch(file);
    off();
  };
}
