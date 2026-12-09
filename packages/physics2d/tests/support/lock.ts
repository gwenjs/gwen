import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The build whose WASM interface lock this package's tests read. */
export const BUILD = "physics2d";

/** One list of rows (`js` or `dts`) of `scripts/wasm-interface/physics2d.lock.json`. */
function lockRows(list: "js" | "dts"): readonly string[] {
  const path = fileURLToPath(
    new URL("../../../../scripts/wasm-interface/physics2d.lock.json", import.meta.url),
  );
  const lock: unknown = JSON.parse(readFileSync(path, "utf8"));
  const rows: unknown =
    typeof lock === "object" && lock !== null ? Reflect.get(lock, list) : undefined;
  if (!Array.isArray(rows) || !rows.every((row) => typeof row === "string")) {
    throw new Error(`physics2d.lock.json has no "${list}" list of rows`);
  }
  return rows;
}

/** Every `<name>(<p1, p2, …>)` row of the `js` list of `scripts/wasm-interface/physics2d.lock.json`. */
export function lockJsRows(): readonly string[] {
  return lockRows("js");
}

/** The parameter count of each export the lock names, by export name. */
export function lockParamCounts(): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const row of lockJsRows()) {
    const match = /^([\w$]+)\((.*)\)$/.exec(row);
    if (match === null) continue;
    const params = match[2] ?? "";
    if (!counts.has(match[1] ?? ""))
      counts.set(match[1] ?? "", params === "" ? 0 : params.split(",").length);
  }
  return counts;
}

// STUB: the test commit only. The next commit reads the `Engine.<name>(...)` rows of the `dts` list.
export function lockDtsParamCounts(): ReadonlyMap<string, number> {
  return new Map();
}
