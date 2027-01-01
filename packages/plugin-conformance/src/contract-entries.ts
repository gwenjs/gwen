import type { GwenContractEntries } from "@gwenjs/schema";
import { ConformanceErrorCodes } from "./errors.generated.js";
import type { ImportSite } from "./import-sources.js";
import type { ConformanceFinding } from "./types.js";

/** Names of each contract entry. `tsc` fails when they differ from the members of `GwenContractEntries`. */
export const CONTRACT_ENTRY_NAMES = {
  visual: { useBox: true, useImage: true, preloadImage: true },
  hud: { useHudText: true },
  backdrop: { useTiles: true, useScenery: true },
} as const satisfies {
  readonly [Entry in keyof GwenContractEntries]-?: {
    readonly [Name in keyof GwenContractEntries[Entry]]-?: true;
  };
};

const NAMES_BY_ID: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries(CONTRACT_ENTRY_NAMES).map(([entry, names]) => [
    `#gwen/${entry}`,
    Object.keys(names),
  ]),
);

/** The names `specifier` exports when it is a contract entry, such as `#gwen/visual`. */
export function contractEntryNames(specifier: string): readonly string[] | undefined {
  return NAMES_BY_ID.get(specifier);
}

/** One `IMPORT_NOT_PUBLIC` per name of `site` that `exported` lacks, on the line of the name. */
export function unexportedNames(
  file: string,
  site: ImportSite,
  exported: readonly string[],
): ConformanceFinding[] {
  const { specifier } = site;
  return site.names
    .filter((imported) => !exported.includes(imported.name))
    .map((imported) => ({
      code: ConformanceErrorCodes.IMPORT_NOT_PUBLIC,
      message:
        imported.name === "default"
          ? `"${specifier}" has no default export`
          : `"${imported.name}" is not exported by "${specifier}"`,
      hint: `Use a name listed in the public API of ${specifier}.`,
      file,
      line: imported.line,
    }));
}

/**
 * A module for Node that stands for the contract entry `specifier`: it has every name, and each
 * one throws when it is called, because the runtime check has no renderer.
 */
export function contractStandInUrl(specifier: string): string | undefined {
  const names = contractEntryNames(specifier);
  if (names === undefined) return undefined;
  const source = names.map((name) => {
    const message = `${name} of "${specifier}" was called: this check has no renderer`;
    return `export function ${name}() {\n  throw new Error(${JSON.stringify(message)});\n}\n`;
  });
  return `data:text/javascript,${encodeURIComponent(source.join(""))}`;
}
