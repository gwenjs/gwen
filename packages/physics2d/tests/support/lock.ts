import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The build whose WASM interface lock this package's tests read. */
export const BUILD = "physics2d";

/** The `list` member of the parsed lock, or `undefined` when the lock has none. */
function listOf(lock: object, list: "js" | "dts" | "fallible"): unknown {
  if (list === "js") return "js" in lock ? lock.js : undefined;
  if (list === "dts") return "dts" in lock ? lock.dts : undefined;
  return "fallible" in lock ? lock.fallible : undefined;
}

/** One list of rows (`js`, `dts` or `fallible`) of `scripts/wasm-interface/physics2d.lock.json`. */
function lockRows(list: "js" | "dts" | "fallible"): readonly string[] {
  const path = fileURLToPath(
    new URL("../../../../scripts/wasm-interface/physics2d.lock.json", import.meta.url),
  );
  const lock: unknown = JSON.parse(readFileSync(path, "utf8"));
  const rows: unknown = typeof lock === "object" && lock !== null ? listOf(lock, list) : undefined;
  if (!Array.isArray(rows) || !rows.every((row) => typeof row === "string")) {
    throw new Error(`physics2d.lock.json has no "${list}" list of rows`);
  }
  return rows;
}

/** Every `<name>(<p1, p2, …>)` row of the `js` list of `scripts/wasm-interface/physics2d.lock.json`. */
export function lockJsRows(): readonly string[] {
  return lockRows("js");
}

/** The `Class.member` names of the `fallible` list of `scripts/wasm-interface/physics2d.lock.json`. */
export function lockFallible(): readonly string[] {
  return lockRows("fallible");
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

/** The parameter count of each `Engine.<name>(...)` row of the `dts` list, by member name. */
export function lockDtsParamCounts(): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const row of lockRows("dts")) {
    const match = /^Engine\.([\w$]+)\((.*?)\)\s*:/.exec(row);
    if (match === null) continue;
    const params = match[2] ?? "";
    counts.set(match[1] ?? "", params === "" ? 0 : params.split(",").length);
  }
  return counts;
}
