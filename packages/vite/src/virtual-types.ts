import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";
import { ENGINE_ENTRIES } from "./pipeline/canonical.js";

/** The six `declare module "#gwen/<x>"` blocks, one per row of `ENGINE_ENTRIES`. */
export function engineEntryDeclarations(): string {
  return ENGINE_ENTRIES.map(
    (entry) => `declare module "${entry.id}" {\n  export * from "${entry.target}";\n}`,
  ).join("\n\n");
}

/**
 * Write `<outDir>/virtual.d.ts`: the engine entry declarations, then the `virtual:gwen/*`
 * declarations of `src/virtual.d.ts`. This is the file `@gwenjs/vite/virtual` points at.
 */
export function writeVirtualTypes(outDir: string): void {
  const virtual = readFileSync(new URL("./virtual.d.ts", import.meta.url), "utf8");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "virtual.d.ts"), `${engineEntryDeclarations()}\n\n${virtual}`);
}

/**
 * Build plugin of this package: writes `virtual.d.ts` in the output folder once the bundle is
 * written. Not at config load: `emptyOutDir` wipes the folder when the build starts.
 */
export function gwenVirtualTypes(): Plugin {
  let outDir = "dist";
  return {
    name: "gwen-virtual-types",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      writeVirtualTypes(outDir);
    },
  };
}
