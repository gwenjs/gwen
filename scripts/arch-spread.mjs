import { unitOfFile } from "./arch-map.mjs";
import { isProductionPath } from "./move-proof.mjs";

/**
 * @param {string[]} lines
 * @returns {string[]}
 */
function visibleLines(lines) {
  /** @type {string[]} */
  const out = [];
  /** @type {string | null} */
  let fence = null;
  for (const line of lines) {
    const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    const marker =
      match && !(match[1]?.[0] === "`" && (match[2] ?? "").includes("`"))
        ? (match[1] ?? null)
        : null;
    if (fence === null && marker) {
      fence = marker;
      continue;
    }
    if (fence !== null) {
      if (
        marker &&
        marker[0] === fence[0] &&
        marker.length >= fence.length &&
        line.trim() === marker
      )
        fence = null;
      continue;
    }
    out.push(line);
  }
  return out;
}

/** @param {string} file */
function norm(file) {
  return String(file).split("\\").join("/");
}

/**
 * @param {unknown} value
 * @param {string} key
 */
function field(value, key) {
  if (typeof value !== "object" || value === null || !(key in value)) return "";
  const read = value[key];
  return typeof read === "string" ? read : "";
}

/** @param {unknown} map */
function unitRecords(map) {
  if (typeof map !== "object" || map === null || !("units" in map) || !Array.isArray(map.units))
    return [];
  return map.units;
}

/**
 * @param {unknown} map
 * @param {readonly string[]} paths
 * @param {readonly string[]} generated
 */
export function spread(map, paths, generated) {
  /** @type {Map<string, unknown>} */
  const byId = new Map();
  for (const unit of unitRecords(map)) {
    const id = field(unit, "id");
    if (id !== "") byId.set(id, unit);
  }
  const generatedSet = new Set();
  for (const file of generated) generatedSet.add(norm(file));
  const seen = new Set();
  let productionFiles = 0;
  let contractFiles = 0;
  let generatedFiles = 0;
  for (const file of paths) {
    const path = norm(file);
    if (path === "") continue;
    if (generatedSet.has(path)) {
      generatedFiles += 1;
      continue;
    }
    const id = unitOfFile(map, path);
    if (id === null) continue;
    const unit = byId.get(id);
    const root = field(unit, "path");
    if (root === "" || !isProductionPath(path)) continue;
    if (path.startsWith(`${root}/tests/`) || path.startsWith(`${root}/bench/`)) continue;
    productionFiles += 1;
    seen.add(id);
    if (field(unit, "role") === "contract") contractFiles += 1;
  }
  const productionUnits = [...seen].sort((a, b) => a.localeCompare(b));
  let crate = false;
  let pkg = false;
  for (const id of productionUnits) {
    const kind = field(byId.get(id), "kind");
    if (kind === "crate") crate = true;
    if (kind === "package") pkg = true;
  }
  return {
    productionUnits,
    productionFiles,
    rustAndTypeScript: crate && pkg,
    contractFiles,
    generatedFiles,
  };
}

/**
 * @param {string} body
 * @returns {{ units: string[] } | null}
 */
export function blastRadius(body) {
  const lines = visibleLines(String(body).split(/\r?\n/));
  const heading = lines.findIndex((line) => /^#{1,6}\s+Blast radius\b/i.test(line));
  if (heading === -1) return null;
  /** @type {string[]} */
  const units = [];
  let sawNone = false;
  for (let index = heading + 1; index < lines.length; index += 1) {
    const trimmed = (lines[index] ?? "").trim();
    if (/^#{1,6}\s+/.test(trimmed)) break;
    if (trimmed === "None.") {
      sawNone = true;
      continue;
    }
    const item = /^(?:[-*]|\d+\.)\s+(.*)$/.exec(trimmed);
    if (!item) continue;
    const text = (item[1] ?? "").trim();
    const quoted = /^`([^`]+)`/.exec(text);
    const id = quoted ? (quoted[1] ?? "").trim() : (text.split(/\s+/)[0] ?? "");
    if (id !== "") units.push(id);
  }
  if (units.length === 0 && !sawNone) return null;
  return { units };
}

/**
 * @param {{ productionUnits?: readonly string[] }} report
 * @param {readonly string[]} declared
 * @returns {string[]}
 */
export function undeclared(report, declared) {
  const listed = new Set(declared);
  return (report.productionUnits ?? []).filter((id) => !listed.has(id));
}
