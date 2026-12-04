/**
 * Stub of the red commit: passes the config through, so every server keeps Vite's shared cache folder.
 * The next commit gives each server a folder of its own.
 */

import { createServer as createViteServer, type InlineConfig, type ViteDevServer } from "vite";

export function createServer(config: InlineConfig): Promise<ViteDevServer> {
  return createViteServer(config);
}
