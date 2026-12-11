import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { layerIndex, layersRuleOf, unitOfFile } from "./arch-map.mjs";
import { sizeReport, splitSizeEntries } from "./arch-size.mjs";
import {
  forbiddenNameFaults,
  forbiddenNameViolations,
  identifierFaults,
  identifierViolations,
} from "./arch-identifiers.mjs";
import { generatedPaths } from "./generated-files.mjs";
import { isProductionPath } from "./move-proof-paths.mjs";

const SOURCE = /\.(?:ts|tsx|mts|cts)$/;
const REFERENCE = /^\/\/\/\s*<reference\s+types\s*=\s*(["'])([^"'\n]*)\1/;
const REGEX_KEYWORDS = new Set(["return", "typeof", "case", "in", "of", "delete", "void", "throw"]);
const MANIFEST_UNIT = "@gwenjs/schema";
const MANIFEST_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"];
const CORE_UNIT = "@gwenjs/core";
const CORE_TEST_ENTRIES = new Set([`${CORE_UNIT}/testing`, `${CORE_UNIT}/node`]);
const CORE_RUNTIME_FIELDS = ["dependencies", "optionalDependencies"];

function gitEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function trackedSources(root) {
  const result = spawnSync("git", ["ls-files", "-z"], {
    cwd: root,
    env: gitEnv(),
    encoding: "buffer",
  });
  if (result.error || (result.status ?? 1) !== 0) throw new Error(`not a git work tree: ${root}`);
  const files = [];
  for (const rel of result.stdout.toString("utf8").split("\0")) {
    const norm = rel.replaceAll("\\", "/");
    if (SOURCE.test(norm)) files.push(norm);
  }
  files.sort();
  return files;
}

function packageNames(map, root) {
  const names = [];
  for (const unit of map.units ?? []) {
    if (unit.kind !== "package" || typeof unit.path !== "string") continue;
    const file = join(root, unit.path, "package.json");
    if (!existsSync(file)) continue;
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed.name === "string" && parsed.name.length > 0)
      names.push({ name: parsed.name, id: unit.id });
  }
  names.sort((a, b) => b.name.length - a.name.length);
  return names;
}

function unitForSpecifier(names, specifier) {
  for (const item of names) {
    if (specifier === item.name || specifier.startsWith(`${item.name}/`)) return item.id;
  }
  return null;
}

function resolveRelative(file, specifier) {
  const parts = [];
  for (const part of `${dirname(file)}/${specifier}`.replaceAll("\\", "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

function importSpecifiers(text) {
  const found = [];
  const n = text.length;
  let i = 0;
  let line = 1;
  const quote = (at) => text[at] === "'" || text[at] === '"' || text[at] === "`";
  const word = (at) => {
    let end = at;
    while (end < n && /[A-Za-z0-9_$]/.test(text[end])) end += 1;
    return text.slice(at, end);
  };
  const reported = new Set();
  const reference = (at, ln) => {
    if (text[at + 2] !== "/" || reported.has(at)) return;
    for (let back = at - 1; back >= 0 && text[back] !== "\n"; back -= 1)
      if (text[back] !== " " && text[back] !== "\t" && text[back] !== "\r") return;
    let end = at;
    while (end < n && text[end] !== "\n") end += 1;
    const match = REFERENCE.exec(text.slice(at, end));
    if (!match) return;
    reported.add(at);
    found.push({ line: ln, specifier: match[2], start: at, form: "reference" });
  };
  const space = (at, ln) => {
    while (at < n) {
      const ch = text[at];
      if (ch === " " || ch === "\t" || ch === "\r") at += 1;
      else if (ch === "\n") {
        ln += 1;
        at += 1;
      } else if (ch === "/" && text[at + 1] === "/") {
        reference(at, ln);
        while (at < n && text[at] !== "\n") at += 1;
      } else if (ch === "/" && text[at + 1] === "*") {
        at += 2;
        while (at < n && !(text[at] === "*" && text[at + 1] === "/")) {
          if (text[at] === "\n") ln += 1;
          at += 1;
        }
        at = Math.min(n, at + 2);
      } else break;
    }
    return [at, ln];
  };
  const regexStarts = (at) => {
    let back = at - 1;
    while (back >= 0 && /\s/.test(text[back])) back -= 1;
    if (back < 0) return true;
    if (/[A-Za-z0-9_$]/.test(text[back])) {
      let begin = back;
      while (begin > 0 && /[A-Za-z0-9_$]/.test(text[begin - 1])) begin -= 1;
      return REGEX_KEYWORDS.has(text.slice(begin, back + 1));
    }
    return !")]}".includes(text[back]);
  };
  const regexEnd = (at) => {
    let inClass = false;
    at += 1;
    while (at < n && text[at] !== "\n") {
      const ch = text[at];
      if (ch === "\\") at += 1;
      else if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      else if (ch === "/" && !inClass) return at + 1;
      at += 1;
    }
    return at;
  };
  const stringAt = (at, ln) => {
    const q = text[at];
    const startLine = ln;
    let value = "";
    at += 1;
    while (at < n && text[at] !== q) {
      if (text[at] === "\\" && at + 1 < n) {
        value += text[at + 1];
        if (text[at + 1] === "\n") ln += 1;
        at += 2;
        continue;
      }
      if (text[at] === "\n") ln += 1;
      value += text[at];
      at += 1;
    }
    return { value, index: Math.min(n, at + 1), line: startLine, lineAt: ln };
  };
  const fromClause = (at, ln) => {
    let depth = 0;
    while (at < n) {
      [at, ln] = space(at, ln);
      if (at >= n) return null;
      const ch = text[at];
      if (quote(at)) {
        const str = stringAt(at, ln);
        at = str.index;
        ln = str.lineAt;
        continue;
      }
      if ("{[(".includes(ch)) {
        depth += 1;
        at += 1;
        continue;
      }
      if ("}])".includes(ch)) {
        depth = Math.max(0, depth - 1);
        at += 1;
        continue;
      }
      if (ch === ";" && depth === 0) return null;
      if (depth === 0 && /[A-Za-z_$]/.test(ch)) {
        const name = word(at);
        if (name === "from") {
          [at, ln] = space(at + name.length, ln);
          if (!quote(at)) return null;
          const str = stringAt(at, ln);
          return {
            specifier: str.value,
            line: str.line,
            index: str.index,
            lineAt: str.lineAt,
            start: at,
          };
        }
        at += name.length;
        continue;
      }
      at += 1;
    }
    return null;
  };
  while (i < n) {
    [i, line] = space(i, line);
    if (i >= n) break;
    if (quote(i)) {
      const str = stringAt(i, line);
      i = str.index;
      line = str.lineAt;
      continue;
    }
    if (text[i] === "/" && regexStarts(i)) {
      i = regexEnd(i);
      continue;
    }
    if (!/[A-Za-z_$]/.test(text[i]) || (i > 0 && /[A-Za-z0-9_$]/.test(text[i - 1]))) {
      i += 1;
      continue;
    }
    const name = word(i);
    const after = i + name.length;
    if (name === "declare") {
      let [at, ln] = space(after, line);
      if (word(at) === "module") [at, ln] = space(at + 6, ln);
      else at = -1;
      if (at >= 0 && (text[at] === "'" || text[at] === '"')) {
        const str = stringAt(at, ln);
        found.push({ line: str.line, specifier: str.value, start: at, form: "declare" });
        i = str.index;
        line = str.lineAt;
        continue;
      }
      i = after;
      continue;
    }
    if (name !== "import" && name !== "export") {
      i = after;
      continue;
    }
    let [at, ln] = space(after, line);
    if (name === "import" && text[at] === ".") {
      i = after;
      continue;
    }
    if (name === "import" && (text[at] === "(" || quote(at))) {
      if (text[at] === "(") [at, ln] = space(at + 1, ln);
      if (quote(at)) {
        const str = stringAt(at, ln);
        found.push({ line: str.line, specifier: str.value, start: at });
        i = str.index;
        line = str.lineAt;
        continue;
      }
      i = at;
      line = ln;
      continue;
    }
    if (name === "export" && word(at) === "type") [at, ln] = space(at + 4, ln);
    if (name === "export" && text[at] !== "{" && text[at] !== "*") {
      i = after;
      continue;
    }
    const hit = fromClause(at, ln);
    if (hit?.specifier) found.push({ line: hit.line, specifier: hit.specifier, start: hit.start });
    if (hit) {
      i = hit.index;
      line = hit.lineAt;
    } else i = after;
  }
  return found;
}

function edgeRule(map, from) {
  return (map.rules ?? []).find((rule) => rule.kind === "edge" && rule.from === from);
}

function relativeRule(map) {
  return (map.rules ?? []).find((rule) => rule.kind === "relative-import");
}

function coreRule(map) {
  return (map.rules ?? []).find((rule) => rule.kind === "core-dependency");
}

function isCoreSpecifier(specifier) {
  return specifier === CORE_UNIT || specifier.startsWith(`${CORE_UNIT}/`);
}

function underPrefix(path, prefix) {
  const base = prefix.replace(/\/+$/, "");
  return path === base || path.startsWith(`${base}/`);
}

function onTestSide(map, rule, file, from) {
  const unit = (map.units ?? []).find((item) => item.id === from);
  if (!unit || typeof unit.path !== "string" || !file.startsWith(`${unit.path}/src/`)) return true;
  const prefixes = rule.testSources?.[from];
  const rel = file.slice(unit.path.length + 1);
  return Array.isArray(prefixes) && prefixes.some((prefix) => underPrefix(rel, prefix));
}

function classifyCore(map, file, from, hit) {
  const rule = coreRule(map);
  if (!rule || !isCoreSpecifier(hit.specifier) || from === CORE_UNIT) return null;
  if (Array.isArray(rule.allow) && rule.allow.includes(from)) return null;
  if (Array.isArray(rule.fixtures) && rule.fixtures.some((path) => underPrefix(file, path)))
    return null;
  if (CORE_TEST_ENTRIES.has(hit.specifier) && onTestSide(map, rule, file, from)) return null;
  return asViolation(rule, file, hit.line, hit.specifier, from, CORE_UNIT);
}

function asViolation(rule, file, line, specifier, from, to) {
  const allowed = Array.isArray(rule.allow) ? rule.allow.slice() : [];
  return {
    rule: rule.id,
    file,
    line,
    specifier,
    from,
    to,
    allowed,
    fix: typeof rule.fix === "string" ? rule.fix : "",
  };
}

function classify(map, names, file, from, hit) {
  if (hit.specifier.startsWith(".")) {
    const to = unitOfFile(map, resolveRelative(file, hit.specifier));
    const rule = relativeRule(map);
    if (to === null || to === from || !rule) return null;
    return asViolation(rule, file, hit.line, hit.specifier, from, to);
  }
  const to = unitForSpecifier(names, hit.specifier);
  const rule = edgeRule(map, from);
  if (to === null || to === from || !rule) return null;
  if (to === CORE_UNIT && coreRule(map)) return null;
  const allow = Array.isArray(rule.allow) ? rule.allow : [];
  if (allow.includes(to)) return null;
  return asViolation(rule, file, hit.line, hit.specifier, from, to);
}

function reached(known, file, specifier) {
  const base = resolveRelative(file, specifier);
  const list = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`];
  if (base.endsWith(".js")) list.unshift(`${base.slice(0, -3)}.ts`, `${base.slice(0, -3)}.tsx`);
  return list.find((path) => known.has(path)) ?? null;
}

function classifyLayer(rule, unit, known, file, hit) {
  if (!hit.specifier.startsWith(".")) return null;
  const low = layerIndex(rule, unit.path, file);
  const target = low < 0 ? null : reached(known, file, hit.specifier);
  const high = target === null ? -1 : layerIndex(rule, unit.path, target);
  if (high <= low) return null;
  const item = asViolation(rule, file, hit.line, hit.specifier, unit.id, unit.id);
  item.allowed = rule.layers.slice(0, low + 1).map((layer) => layer.name);
  return item;
}

function forbiddenRule(map, from, specifier) {
  return (map.rules ?? []).find(
    (rule) =>
      rule.kind === "forbidden-specifier" && rule.from === from && rule.specifier === specifier,
  );
}

function classifyForbidden(map, names, file, from, hit) {
  const rule = forbiddenRule(map, from, hit.specifier);
  if (!rule) return null;
  if (rule.files !== "all" && !scansNames(map, file)) return null;
  const to = unitForSpecifier(names, hit.specifier);
  if (to === null) return null;
  return asViolation(rule, file, hit.line, hit.specifier, from, to);
}

function scansNames(map, file) {
  if (!isProductionPath(file)) return false;
  const norm = file.replaceAll("\\", "/");
  return (map.units ?? []).some(
    (unit) => typeof unit.path === "string" && norm.startsWith(`${unit.path}/src/`),
  );
}

function namesRule(map, from) {
  const rules = map.rules ?? [];
  return (
    rules.find((rule) => rule.kind === "names" && rule.from === from) ??
    rules.find((rule) => rule.kind === "names" && !Object.hasOwn(rule, "from")) ??
    null
  );
}

function classifyName(map, file, from, hit) {
  const rule = namesRule(map, from);
  if (!rule || hit.to === from) return null;
  if (hit.to === CORE_UNIT && coreRule(map)) return null;
  const edge = edgeRule(map, from);
  const source = rule.from === from ? rule : edge;
  const allow = source && Array.isArray(source.allow) ? source.allow : [];
  if (allow.includes(hit.to)) return null;
  const item = asViolation(rule, file, hit.line, hit.specifier, from, hit.to);
  item.allowed = allow.slice();
  return item;
}

function readQuoted(text, at, line) {
  const quote = text[at];
  const start = line;
  let value = "";
  const n = text.length;
  at += 1;
  while (at < n && text[at] !== quote) {
    if (text[at] === "\\" && at + 1 < n) {
      value += text[at + 1];
      if (text[at + 1] === "\n") line += 1;
      at += 2;
      continue;
    }
    if (text[at] === "\n") line += 1;
    value += text[at];
    at += 1;
  }
  return { value, index: Math.min(n, at + 1), line: start, lineAt: line };
}

function readTemplate(text, at, line) {
  const parts = [];
  const n = text.length;
  at += 1;
  let value = "";
  let partLine = line;
  const push = () => {
    parts.push({ value, line: partLine });
    value = "";
  };
  while (at < n) {
    const ch = text[at];
    if (ch === "\\" && at + 1 < n) {
      value += text[at + 1];
      if (text[at + 1] === "\n") line += 1;
      at += 2;
      continue;
    }
    if (ch === "`") {
      push();
      return { parts, index: at + 1, lineAt: line };
    }
    if (ch === "$" && text[at + 1] === "{") {
      push();
      at += 2;
      let depth = 1;
      while (at < n && depth > 0) {
        const cur = text[at];
        if (cur === "'" || cur === '"' || cur === "`") {
          const inner = cur === "`" ? readTemplate(text, at, line) : readQuoted(text, at, line);
          at = inner.index;
          line = inner.lineAt;
          continue;
        }
        if (cur === "\n") line += 1;
        if (cur === "{") depth += 1;
        if (cur === "}") depth -= 1;
        at += 1;
      }
      partLine = line;
      continue;
    }
    if (ch === "\n") line += 1;
    value += ch;
    at += 1;
  }
  push();
  return { parts, index: at, lineAt: line };
}

function unitsIn(value, line, catalog, found) {
  let cursor = 0;
  while (cursor < value.length) {
    let matched = null;
    for (const item of catalog) {
      if (!value.startsWith(item.name, cursor)) continue;
      const next = value[cursor + item.name.length];
      if (next !== undefined && /[A-Za-z0-9_.-]/.test(next)) continue;
      matched = item;
      break;
    }
    if (!matched) {
      cursor += 1;
      continue;
    }
    const rel = value.slice(0, cursor).split("\n").length - 1;
    found.push({ line: line + rel, specifier: matched.name, to: matched.id });
    cursor += matched.name.length;
  }
}

function nameSpecifiers(text, skipAt, catalog) {
  const found = [];
  const n = text.length;
  let i = 0;
  let line = 1;
  let expectModule = false;
  let expectDeclare = false;
  while (i < n) {
    const ch = text[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      if (ch === "\n") line += 1;
      i += 1;
      continue;
    }
    if (ch === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      if (text[i + 1] === "/") {
        while (i < n && text[i] !== "\n") i += 1;
        continue;
      }
      i += 2;
      while (i < n && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] === "\n") line += 1;
        i += 1;
      }
      i = Math.min(n, i + 2);
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const token = ch === "`" ? readTemplate(text, i, line) : readQuoted(text, i, line);
      if (!expectDeclare && !skipAt.has(i)) {
        if (ch === "`")
          for (const part of token.parts) unitsIn(part.value, part.line, catalog, found);
        else unitsIn(token.value, token.line, catalog, found);
      }
      expectDeclare = false;
      expectModule = false;
      i = token.index;
      line = token.lineAt;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(text[i - 1]))) {
      let end = i;
      while (end < n && /[A-Za-z0-9_$]/.test(text[end])) end += 1;
      const word = text.slice(i, end);
      if (expectModule && word === "module") expectDeclare = true;
      else expectDeclare = false;
      expectModule = word === "declare";
      i = end;
      continue;
    }
    expectModule = false;
    expectDeclare = false;
    i += 1;
  }
  return found;
}

function manifestLine(text, field, name) {
  const start = new RegExp(`"${field}"\\s*:`).exec(text);
  if (!start) return 1;
  const key = new RegExp(`"${name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}"\\s*:`).exec(
    text.slice(start.index),
  );
  const at = start.index + (key ? key.index : 0);
  return text.slice(0, at).split("\n").length;
}

function manifestViolations(map, names, root) {
  const unit = (map.units ?? []).find((item) => item.id === MANIFEST_UNIT);
  const rule = edgeRule(map, MANIFEST_UNIT);
  if (!unit || typeof unit.path !== "string" || !rule) return [];
  const file = `${unit.path}/package.json`;
  const path = join(root, file);
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8");
  const parsed = JSON.parse(text);
  const allow = Array.isArray(rule.allow) ? rule.allow : [];
  const found = [];
  for (const field of MANIFEST_FIELDS) {
    const block = parsed[field];
    if (!block || typeof block !== "object") continue;
    for (const name of Object.keys(block)) {
      if (!name.startsWith("@gwenjs/")) continue;
      const to = unitForSpecifier(names, name) ?? name;
      if (to === MANIFEST_UNIT || allow.includes(to)) continue;
      if (to === CORE_UNIT && coreRule(map)) continue;
      found.push(asViolation(rule, file, manifestLine(text, field, name), name, MANIFEST_UNIT, to));
    }
  }
  return found;
}

function coreManifestViolations(map, root) {
  const rule = coreRule(map);
  if (!rule) return [];
  const allow = Array.isArray(rule.allow) ? rule.allow : [];
  const found = [];
  for (const unit of map.units ?? []) {
    if (unit.kind !== "package" || typeof unit.path !== "string") continue;
    if (unit.id === CORE_UNIT || allow.includes(unit.id)) continue;
    const file = `${unit.path}/package.json`;
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    const parsed = JSON.parse(text);
    for (const field of CORE_RUNTIME_FIELDS) {
      const block = parsed[field];
      if (!block || typeof block !== "object" || !Object.hasOwn(block, CORE_UNIT)) continue;
      const line = manifestLine(text, field, CORE_UNIT);
      found.push(asViolation(rule, file, line, CORE_UNIT, unit.id, CORE_UNIT));
    }
  }
  return found;
}

export function findViolations(map, root) {
  const names = packageNames(map, root);
  const files = trackedSources(root);
  const generated = new Set(
    generatedPaths(
      root,
      files.filter((file) => scansNames(map, file)),
    ),
  );
  const known = new Set(files);
  const found = [];
  for (const file of files) {
    const from = unitOfFile(map, file);
    if (from === null) continue;
    const layered = layersRuleOf(map.rules ?? [], from);
    const unit = layered ? map.units.find((item) => item.id === from) : null;
    let text;
    try {
      text = readFileSync(join(root, file), "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") continue;
      throw error;
    }
    const hits = importSpecifiers(text);
    for (const hit of hits) {
      const core = classifyCore(map, file, from, hit);
      if (core) found.push(core);
      if (hit.form !== undefined) {
        const ambient = hit.specifier.startsWith(".")
          ? null
          : classify(map, names, file, from, hit);
        if (ambient) found.push(ambient);
        continue;
      }
      const item = classify(map, names, file, from, hit);
      if (item) found.push(item);
      const banned = classifyForbidden(map, names, file, from, hit);
      if (banned) found.push(banned);
      const upward = layered ? classifyLayer(layered, unit, known, file, hit) : null;
      if (upward) found.push(upward);
    }
    if (!scansNames(map, file) || generated.has(file)) continue;
    const skip = new Set(hits.map((hit) => hit.start));
    for (const hit of nameSpecifiers(text, skip, names)) {
      const item = classifyName(map, file, from, hit);
      if (item) found.push(item);
    }
    found.push(...identifierViolations(map, file, from, text));
    found.push(...forbiddenNameViolations(map, file, from, text));
  }
  found.push(...manifestViolations(map, names, root));
  found.push(...coreManifestViolations(map, root));
  found.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return found;
}

const USAGE = "usage: node scripts/arch-check.mjs --map <file> --baseline <file> --root <dir>\n";

function identity(rule, file, to) {
  return `${rule}\0${file}\0${to}`;
}

function entryFaults(map, entries) {
  const rules = new Set();
  for (const rule of map.rules ?? []) if (typeof rule.id === "string") rules.add(rule.id);
  const units = new Set();
  for (const unit of map.units ?? []) if (typeof unit.id === "string") units.add(unit.id);
  const seen = new Set();
  const lines = [];
  for (const entry of entries) {
    const file = typeof entry.file === "string" ? entry.file : "";
    if (!rules.has(entry.rule)) {
      lines.push(`${file}: unknown rule ${entry.rule}`);
      continue;
    }
    if (!units.has(entry.to)) {
      lines.push(`${file}: unknown to ${entry.to}`);
      continue;
    }
    if (unitOfFile(map, file) !== entry.from) {
      lines.push(`${file}: from ${entry.from} is not the unit owning file`);
      continue;
    }
    if (!Object.hasOwn(entry, "count")) {
      lines.push(`${file}: count is missing`);
      continue;
    }
    const { count } = entry;
    if (typeof count !== "number" || !Number.isInteger(count)) {
      lines.push(`${file}: count is not an integer`);
      continue;
    }
    if (count < 1) {
      lines.push(`${file}: count below 1`);
      continue;
    }
    const key = identity(entry.rule, file, entry.to);
    if (seen.has(key)) {
      lines.push(`${file}: duplicate rule+file+to`);
      continue;
    }
    seen.add(key);
  }
  return lines;
}

function formatBlock(item) {
  const allowed = item.allowed.length === 0 ? "none" : item.allowed.join(", ");
  return `${item.rule}\n${item.file}:${item.line}\n${item.specifier}\n${item.to}\nallowed: ${allowed}\n${item.fix}`;
}

function reportDiff(entries, found) {
  const groups = new Map();
  for (const item of found) {
    const key = identity(item.rule, item.file, item.to);
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  const used = new Set();
  const rows = [];
  for (const entry of entries) {
    const key = identity(entry.rule, entry.file, entry.to);
    used.add(key);
    const count = groups.get(key)?.length ?? 0;
    if (count > entry.count)
      rows.push(`${entry.file}: count ${count} found, ${entry.count} recorded`);
    else if (count < entry.count)
      rows.push(`${entry.file}: no longer occurs: remove it from the baseline`);
  }
  const blocks = [];
  for (const item of found) {
    if (used.has(identity(item.rule, item.file, item.to))) continue;
    blocks.push(formatBlock(item));
  }
  const parts = [];
  if (blocks.length > 0) parts.push(blocks.join("\n\n"));
  if (rows.length > 0) parts.push(rows.join("\n"));
  return parts.length === 0 ? "" : `${parts.join("\n")}\n`;
}

export function dependencyRun(entries, found) {
  const groups = new Map();
  for (const item of found) {
    const key = identity(item.rule, item.file, item.to);
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  const used = new Set();
  const violations = [];
  const stale = [];
  for (const entry of entries) {
    const key = identity(entry.rule, entry.file, entry.to);
    used.add(key);
    const hits = groups.get(key) ?? [];
    if (hits.length > entry.count) violations.push(...hits);
    else if (hits.length < entry.count) stale.push(entry);
  }
  for (const item of found) {
    if (!used.has(identity(item.rule, item.file, item.to))) violations.push(item);
  }
  return { violations, stale };
}

function coreRuleFaults(map) {
  const units = new Set((map.units ?? []).map((unit) => unit.id));
  const lines = [];
  for (const rule of map.rules ?? []) {
    if (rule.kind !== "core-dependency") continue;
    for (const id of Array.isArray(rule.allow) ? rule.allow : [])
      if (!units.has(id)) lines.push(`${rule.id}: unknown unit ${id}`);
    for (const [id, prefixes] of Object.entries(rule.testSources ?? {})) {
      if (!units.has(id)) lines.push(`${rule.id}: unknown unit ${id}`);
      for (const prefix of Array.isArray(prefixes) ? prefixes : []) {
        if (typeof prefix !== "string" || !underPrefix(prefix, "src"))
          lines.push(`${rule.id}: testSources ${prefix} of ${id} is not under src/`);
      }
    }
    for (const path of Array.isArray(rule.fixtures) ? rule.fixtures : []) {
      if (typeof path !== "string" || path.replace(/\/+$/, "") === "")
        lines.push(`${rule.id}: empty fixtures entry`);
    }
  }
  return lines;
}

function ruleFaults(map) {
  const lines = [...identifierFaults(map), ...forbiddenNameFaults(map), ...coreRuleFaults(map)];
  for (const rule of map.rules ?? []) {
    if (rule.kind !== "forbidden-specifier" || !Object.hasOwn(rule, "files")) continue;
    if (rule.files !== "src" && rule.files !== "all")
      lines.push(`${rule.id}: files must be "src" or "all"`);
  }
  return lines;
}

export function DependencyCheck(map, baseline, root) {
  const faults = [...ruleFaults(map), ...entryFaults(map, baseline.entries)];
  if (faults.length > 0) return { code: 1, stdout: `${faults.join("\n")}\n` };
  const { sized, rest } = splitSizeEntries(map, baseline.entries);
  const report = reportDiff(rest, findViolations(map, root)) + sizeReport(map, sized, root);
  if (report === "") return { code: 0, stdout: "arch-check: ok\n" };
  return { code: 1, stdout: report };
}

function parseArgs(argv) {
  const out = { map: "", baseline: "", root: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag !== "--map" && flag !== "--baseline" && flag !== "--root") return null;
    if (typeof value !== "string" || value.length === 0 || value.startsWith("--")) return null;
    const key = flag.slice(2);
    if (out[key] !== "") return null;
    out[key] = value;
    i += 1;
  }
  if (out.map === "" || out.baseline === "" || out.root === "") return null;
  return out;
}

function loadJson(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const map = loadJson(args.map);
  if (map === null) {
    process.stderr.write(`${args.map}\n`);
    process.exit(2);
  }
  const baseline = loadJson(args.baseline);
  const entriesOk =
    baseline !== null &&
    typeof baseline === "object" &&
    !Array.isArray(baseline) &&
    Array.isArray(baseline.entries);
  if (!entriesOk) {
    process.stderr.write(`${args.baseline}\n`);
    process.exit(2);
  }
  const result = DependencyCheck(map, baseline, args.root);
  process.stdout.write(result.stdout);
  if (result.code !== 0) process.exit(result.code);
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) main();
