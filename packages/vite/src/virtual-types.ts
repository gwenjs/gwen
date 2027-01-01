import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { GwenContractEntries } from "@gwenjs/schema";
import type { Plugin } from "vite";
import { ENGINE_ENTRIES } from "./pipeline/canonical.js";

/** The six `declare module "#gwen/<x>"` blocks, one per row of `ENGINE_ENTRIES`. */
export function engineEntryDeclarations(): string {
  return ENGINE_ENTRIES.map(
    (entry) => `declare module "${entry.id}" {\n  export * from "${entry.target}";\n}`,
  ).join("\n\n");
}

/** The entries schema declares. A key added to `GwenContractEntries` is a type error here. */
const CONTRACT_ENTRIES = { visual: true, hud: true, backdrop: true } satisfies Record<
  keyof GwenContractEntries,
  true
>;

/** The `#gwen/<entry>` blocks of the contract entries, typed by the contract, for a kit. */
function contractEntryDeclarations(): string {
  return Object.keys(CONTRACT_ENTRIES)
    .map((entry) =>
      [
        `declare module "#gwen/${entry}" {`,
        `  const entry: import("@gwenjs/app").GwenContractEntries["${entry}"];`,
        "  export = entry;",
        "}",
      ].join("\n"),
    )
    .join("\n\n");
}

/**
 * Write `<outDir>/virtual.d.ts`: the engine entry declarations, the contract entry ones, then
 * the `virtual:gwen/*` declarations of `src/virtual.d.ts`. `@gwenjs/vite/virtual` points at it.
 */
export function writeVirtualTypes(outDir: string): void {
  const virtual = readFileSync(new URL("./virtual.d.ts", import.meta.url), "utf8");
  mkdirSync(outDir, { recursive: true });
  const entries = `${engineEntryDeclarations()}\n\n${contractEntryDeclarations()}`;
  writeFileSync(join(outDir, "virtual.d.ts"), `${entries}\n\n${virtual}`);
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
