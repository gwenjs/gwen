import { layerIndex, layersRuleOf } from "./arch-map.mjs";
import { declaresName, exposedSpans, importSpans } from "./arch-exposed.mjs";

const START = /[A-Za-z_$]/;
const PART = /[A-Za-z0-9_$]/;

function skipQuoted(text, at, line) {
  const quote = text[at];
  let i = at + 1;
  let ln = line;
  while (i < text.length && text[i] !== quote) {
    if (text[i] === "\\" && i + 1 < text.length) {
      if (text[i + 1] === "\n") ln += 1;
      i += 2;
      continue;
    }
    if (text[i] === "\n") ln += 1;
    i += 1;
  }
  return { index: Math.min(text.length, i + 1), line: ln };
}

// Walks the characters of a template literal up to its closing backtick or to the next `${`.
function skipTemplate(text, at, line) {
  let i = at;
  let ln = line;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      if (text[i + 1] === "\n") ln += 1;
      i += 2;
      continue;
    }
    if (ch === "`") return { index: i + 1, line: ln, open: false };
    if (ch === "$" && text[i + 1] === "{") return { index: i + 2, line: ln, open: true };
    if (ch === "\n") ln += 1;
    i += 1;
  }
  return { index: i, line: ln, open: false };
}

/**
 * Reads the identifier words of a source text. Comments, strings and the literal parts of
 * templates are skipped; the code inside a template `${...}` is read.
 * @returns {{ name: string, line: number, start: number, end: number }[]}
 */
export function identifierWords(text) {
  const found = [];
  const n = text.length;
  const braces = [];
  let i = 0;
  let line = 1;
  while (i < n) {
    const ch = text[i];
    if (ch === "\n") line += 1;
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i += 1;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i += 1;
    } else if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < n && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] === "\n") line += 1;
        i += 1;
      }
      i = Math.min(n, i + 2);
    } else if (ch === "'" || ch === '"') {
      ({ index: i, line } = skipQuoted(text, i, line));
    } else if (ch === "`") {
      const part = skipTemplate(text, i + 1, line);
      ({ index: i, line } = part);
      if (part.open) braces.push(0);
    } else if (ch === "{" && braces.length > 0) {
      braces[braces.length - 1] += 1;
      i += 1;
    } else if (ch === "}" && braces.length > 0) {
      i += 1;
      if (braces[braces.length - 1] > 0) braces[braces.length - 1] -= 1;
      else {
        braces.pop();
        const part = skipTemplate(text, i, line);
        ({ index: i, line } = part);
        if (part.open) braces.push(0);
      }
    } else if (START.test(ch) && (i === 0 || !PART.test(text[i - 1]))) {
      let end = i;
      while (end < n && PART.test(text[end])) end += 1;
      found.push({ name: text.slice(i, end), line, start: i, end });
      i = end;
    } else {
      i += 1;
    }
  }
  return found;
}

function identifierRules(map, from) {
  return (map.rules ?? []).filter((rule) => rule.kind === "identifiers" && rule.from === from);
}

/** Violations of the `identifiers` rules of the unit `from` in one production `src` file. */
export function identifierViolations(map, file, from, text) {
  const rules = identifierRules(map, from);
  if (rules.length === 0) return [];
  const words = identifierWords(text);
  const found = [];
  for (const rule of rules) {
    const allow = Array.isArray(rule.allow) ? rule.allow : [];
    const banned = Array.isArray(rule.words) ? rule.words.filter((word) => word !== "") : [];
    for (const hit of words) {
      if (allow.includes(hit.name) || !banned.some((word) => hit.name.includes(word))) continue;
      found.push({
        rule: rule.id,
        file,
        line: hit.line,
        specifier: hit.name,
        from,
        to: from,
        allowed: allow.slice(),
        fix: typeof rule.fix === "string" ? rule.fix : "",
      });
    }
  }
  return found;
}

function filled(value) {
  return typeof value === "string" && value.length > 0;
}

/** Map faults of the `identifiers` rules, one printed line each. */
export function identifierFaults(map) {
  const units = new Set((map.units ?? []).map((unit) => unit.id));
  const lines = [];
  for (const rule of map.rules ?? []) {
    if (rule.kind !== "identifiers") continue;
    if (!Array.isArray(rule.words) || rule.words.length === 0 || !rule.words.every(filled))
      lines.push(`${rule.id}: words must hold at least one non-empty string`);
    if (!units.has(rule.from)) lines.push(`${rule.id}: from names no unit`);
    if (!filled(rule.record) || !filled(rule.fix))
      lines.push(`${rule.id}: record and fix are required`);
  }
  return lines;
}

function inEntries(map, from, file) {
  const layered = layersRuleOf(map.rules ?? [], from);
  const unit = (map.units ?? []).find((item) => item.id === from);
  if (!layered || !unit) return false;
  const index = layerIndex(layered, unit.path, file);
  return index >= 0 && layered.layers[index].name === "entries";
}

function within(spans, word) {
  return spans.some(([start, end]) => word.start >= start && word.start < end);
}

/** The first hit of `rule.name` that no category keeps, or undefined. */
function firstFault(map, rule, file, text, words) {
  if (inEntries(map, rule.from, file) || declaresName(text, words, rule.name)) return undefined;
  const hits = words.filter((word) => word.name === rule.name);
  const signatures = Array.isArray(rule.expose) ? exposedSpans(text, words, rule.expose) : [];
  const exposed = hits.filter((word) => within(signatures, word));
  const imports = exposed.length > 0 ? importSpans(text, words) : [];
  return hits.find((word) => !exposed.includes(word) && !within(imports, word));
}

/**
 * Violations of the `forbidden-name` rules of the unit `from` in one production `src` file:
 * one hit per file, on the first exact word of code equal to the name that no category keeps.
 * A file keeps its hits when it is of the `entries` layer of the unit or declares the name; the
 * signature of an exported declaration the rule lists in `expose`, and the import of that file,
 * are kept too.
 */
export function forbiddenNameViolations(map, file, from, text) {
  const found = [];
  const words = (map.rules ?? []).some(
    (rule) => rule.kind === "forbidden-name" && rule.from === from,
  )
    ? identifierWords(text)
    : [];
  for (const rule of map.rules ?? []) {
    if (rule.kind !== "forbidden-name" || rule.from !== from || !filled(rule.name)) continue;
    const hit = firstFault(map, rule, file, text, words);
    if (hit === undefined) continue;
    found.push({
      rule: rule.id,
      file,
      line: hit.line,
      specifier: rule.name,
      from,
      to: from,
      allowed: [],
      fix: typeof rule.fix === "string" ? rule.fix : "",
    });
  }
  return found;
}

/** Map faults of the `forbidden-name` rules, one printed line each. */
export function forbiddenNameFaults(map) {
  const units = new Set((map.units ?? []).map((unit) => unit.id));
  const lines = [];
  for (const rule of map.rules ?? []) {
    if (rule.kind !== "forbidden-name") continue;
    if (!filled(rule.name)) lines.push(`${rule.id}: name must be a non-empty string`);
    if (!units.has(rule.from)) lines.push(`${rule.id}: from names no unit`);
    if (!filled(rule.record) || !filled(rule.fix))
      lines.push(`${rule.id}: record and fix are required`);
  }
  return lines;
}
