/** `gwen:auto-imports`: a file with a bare `defineZone` and `useZones` gets one import of the zone entry. */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";

const coreDir = fileURLToPath(new URL("../../core", import.meta.url));

it("bare defineZone and useZones are imported", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-zone-ai-")));
  const files: Record<string, string> = {
    "package.json": '{ "name": "zone-ai-project", "type": "module" }\n',
    "gwen.config.ts": "export default { modules: [] };\n",
    "index.html": "<!doctype html><html><body></body></html>\n",
    "src/zones.ts": "export const used = [defineZone, useZones];\n",
  };
  for (const [file, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), source);
  }
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  symlinkSync(coreDir, join(root, "node_modules", "@gwenjs", "core"), "dir");
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    clearScreen: false,
    plugins: [...gwen(), withoutPrebundle()],
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null, fs: { allow: [root] } },
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (typeof address !== "object" || address === null) throw new Error("no address");
    const body = await (await fetch(`http://127.0.0.1:${address.port}/src/zones.ts`)).text();
    const imports = [
      ...body.matchAll(
        /import\s*\{([^}]*)\}\s*from\s*["'][^"']*(?:@gwenjs\/core\/zone|\/zone-entry\.js)["']/g,
      ),
    ];
    const names = imports.flatMap((found) => (found[1] ?? "").split(",").map((n) => n.trim()));
    expect([imports.length, names.sort()]).toEqual([1, ["defineZone", "useZones"]]);
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
