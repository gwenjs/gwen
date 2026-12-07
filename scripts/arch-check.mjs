import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { unitOfFile } from "./arch-map.mjs";

const SOURCE = /\.(?:ts|tsx|mts|cts)$/;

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
  const space = (at, ln) => {
    while (at < n) {
      const ch = text[at];
      if (ch === " " || ch === "\t" || ch === "\r") at += 1;
      else if (ch === "\n") {
        ln += 1;
        at += 1;
      } else if (ch === "/" && text[at + 1] === "/") while (at < n && text[at] !== "\n") at += 1;
      else if (ch === "/" && text[at + 1] === "*") {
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
      if (quote(at)) { const str = stringAt(at, ln); at = str.index; ln = str.lineAt; continue; }
      if ("{[(".includes(ch)) { depth += 1; at += 1; continue; }
      if ("}])".includes(ch)) { depth = Math.max(0, depth - 1); at += 1; continue; }
      if (ch === ";" && depth === 0) return null;
      if (depth === 0 && /[A-Za-z_$]/.test(ch)) {
        const name = word(at);
        if (name === "from") {
          [at, ln] = space(at + name.length, ln);
          if (!quote(at)) return null;
          const str = stringAt(at, ln);
          return { specifier: str.value, line: str.line, index: str.index, lineAt: str.lineAt };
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
    if (quote(i)) { const str = stringAt(i, line); i = str.index; line = str.lineAt; continue; }
    if (!/[A-Za-z_$]/.test(text[i]) || (i > 0 && /[A-Za-z0-9_$]/.test(text[i - 1]))) { i += 1; continue; }
    const name = word(i);
    const after = i + name.length;
    if (name !== "import" && name !== "export") { i = after; continue; }
    let [at, ln] = space(after, line);
    if (name === "import" && text[at] === ".") { i = after; continue; }
    if (name === "import" && (text[at] === "(" || quote(at))) {
      if (text[at] === "(") [at, ln] = space(at + 1, ln);
      if (quote(at)) { const str = stringAt(at, ln); found.push({ line: str.line, specifier: str.value }); i = str.index; line = str.lineAt; continue; }
      i = at;
      line = ln;
      continue;
    }
    if (name === "export" && word(at) === "type") [at, ln] = space(at + 4, ln);
    if (name === "export" && text[at] !== "{" && text[at] !== "*") { i = after; continue; }
    const hit = fromClause(at, ln);
    if (hit?.specifier) found.push({ line: hit.line, specifier: hit.specifier });
    if (hit) { i = hit.index; line = hit.lineAt; }
    else i = after;
  }
  return found;
}

function edgeRule(map, from) {
  return (map.rules ?? []).find((rule) => rule.kind === "edge" && rule.from === from);
}

function relativeRule(map) {
  return (map.rules ?? []).find((rule) => rule.kind === "relative-import");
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
  const allow = Array.isArray(rule.allow) ? rule.allow : [];
  if (allow.includes(to)) return null;
  return asViolation(rule, file, hit.line, hit.specifier, from, to);
}

export function findViolations(map, root) {
  const names = packageNames(map, root);
  const found = [];
  for (const file of trackedSources(root)) {
    const from = unitOfFile(map, file);
    if (from === null) continue;
    let text;
    try {
      text = readFileSync(join(root, file), "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") continue;
      throw error;
    }
    for (const hit of importSpecifiers(text)) {
      const item = classify(map, names, file, from, hit);
      if (item) found.push(item);
    }
  }
  found.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return found;
}
