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
  const wordAt = (at) => {
    let end = at;
    while (end < n && /[A-Za-z0-9_$]/.test(text[end])) end += 1;
    return text.slice(at, end);
  };
  const isQuote = (at) => text[at] === "'" || text[at] === '"' || text[at] === "`";
  const skipSpace = (at, ln) => {
    while (at < n) {
      const ch = text[at];
      if (ch === " " || ch === "\t" || ch === "\r") {
        at += 1;
        continue;
      }
      if (ch === "\n") {
        ln += 1;
        at += 1;
        continue;
      }
      if (ch === "/" && text[at + 1] === "/") {
        while (at < n && text[at] !== "\n") at += 1;
        continue;
      }
      if (ch === "/" && text[at + 1] === "*") {
        at += 2;
        while (at < n && !(text[at] === "*" && text[at + 1] === "/")) {
          if (text[at] === "\n") ln += 1;
          at += 1;
        }
        at = Math.min(n, at + 2);
        continue;
      }
      break;
    }
    return [at, ln];
  };
  const readString = (at, ln) => {
    const quote = text[at];
    const start = ln;
    let value = "";
    at += 1;
    while (at < n && text[at] !== quote) {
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
    return { value, index: Math.min(n, at + 1), line: start, lineAt: ln };
  };
  const take = (str) => {
    found.push({ line: str.line, specifier: str.value });
    i = str.index;
    line = str.lineAt;
  };
  const fromString = (at, ln) => {
    let depth = 0;
    while (at < n) {
      const ch = text[at];
      if (ch === " " || ch === "\t" || ch === "\r") {
        at += 1;
        continue;
      }
      if (ch === "\n") {
        ln += 1;
        at += 1;
        continue;
      }
      if (ch === "/" && (text[at + 1] === "/" || text[at + 1] === "*")) {
        [at, ln] = skipSpace(at, ln);
        continue;
      }
      if (isQuote(at)) {
        const str = readString(at, ln);
        at = str.index;
        ln = str.lineAt;
        continue;
      }
      if (ch === "{" || ch === "(" || ch === "[") {
        depth += 1;
        at += 1;
        continue;
      }
      if (ch === "}" || ch === ")" || ch === "]") {
        depth = Math.max(0, depth - 1);
        at += 1;
        continue;
      }
      if (ch === ";" && depth === 0) return null;
      if (depth === 0 && /[A-Za-z_$]/.test(ch)) {
        const word = wordAt(at);
        if (word === "from") {
          [at, ln] = skipSpace(at + word.length, ln);
          if (!isQuote(at)) return null;
          const str = readString(at, ln);
          return { specifier: str.value, line: str.line, index: str.index, lineAt: str.lineAt };
        }
        at += word.length;
        continue;
      }
      at += 1;
    }
    return null;
  };
  while (i < n) {
    [i, line] = skipSpace(i, line);
    if (i >= n) break;
    if (isQuote(i)) {
      const str = readString(i, line);
      i = str.index;
      line = str.lineAt;
      continue;
    }
    if (!/[A-Za-z_$]/.test(text[i]) || (i > 0 && /[A-Za-z0-9_$]/.test(text[i - 1]))) {
      i += 1;
      continue;
    }
    const word = wordAt(i);
    const after = i + word.length;
    if (word !== "import" && word !== "export") {
      i = after;
      continue;
    }
    let [at, ln] = skipSpace(after, line);
    if (word === "import" && text[at] === ".") {
      i = after;
      continue;
    }
    if (word === "import" && text[at] === "(") {
      [at, ln] = skipSpace(at + 1, ln);
      if (isQuote(at)) {
        take(readString(at, ln));
        continue;
      }
      i = at;
      line = ln;
      continue;
    }
    if (word === "import" && isQuote(at)) {
      take(readString(at, ln));
      continue;
    }
    if (word === "export" && wordAt(at) === "type") [at, ln] = skipSpace(at + 4, ln);
    if (word === "export" && text[at] !== "{" && text[at] !== "*") {
      i = after;
      continue;
    }
    const hit = fromString(at, ln);
    if (hit?.specifier) found.push({ line: hit.line, specifier: hit.specifier });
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

function asViolation(rule, file, line, specifier, from, to) {
  return {
    rule: rule.id,
    file,
    line,
    specifier,
    from,
    to,
    allowed: Array.isArray(rule.allow) ? rule.allow.slice() : [],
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
    const text = readFileSync(join(root, file), "utf8");
    for (const hit of importSpecifiers(text)) {
      const item = classify(map, names, file, from, hit);
      if (item) found.push(item);
    }
  }
  found.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return found;
}
