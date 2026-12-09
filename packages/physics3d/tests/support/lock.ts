import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The build whose WASM interface lock this package's tests read. */
export const BUILD = "physics3d";

/** Every `<name>(<p1, p2, …>)` row of the `js` list of `scripts/wasm-interface/physics3d.lock.json`. */
export function lockJsRows(): readonly string[] {
  const path = fileURLToPath(
    new URL("../../../../scripts/wasm-interface/physics3d.lock.json", import.meta.url),
  );
  const lock: unknown = JSON.parse(readFileSync(path, "utf8"));
  const js: unknown =
    typeof lock === "object" && lock !== null ? Reflect.get(lock, "js") : undefined;
  if (!Array.isArray(js) || !js.every((row) => typeof row === "string")) {
    throw new Error('physics3d.lock.json has no "js" list of rows');
  }
  return js;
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
