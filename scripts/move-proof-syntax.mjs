export function normalize(text) {
  let out = "";
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (quote) {
      out += c;
      if (c === "\\" && i + 1 < text.length) {
        out += next;
        i += 1;
        continue;
      }
      if (c === quote) quote = "";
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      quote = c;
      out += c;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") continue;
    out += c;
  }
  return out;
}
// Glue lines of the move proof: an import, a re-export or a Rust `use` whose
// only change is the module path. Names, aliases and the `type` word must
// stay equal. An import is read line by line: the last line of a multi-line
// import (`} from "x";`) is masked like a one-line import. A re-export is read
// as a whole statement (`statementAt`).

const DYNAMIC = /^(.*?\bimport\(\s*)(['"`])[^'"`]*\2(\s*\).*)$/;
const SIDE_EFFECT = /^(import\s+)(['"`])[^'"`]*\2(\s*;?)$/;
const FROM_TAIL = /^([^'"`]*\bfrom\s+)(['"`])[^'"`]*\2(\s*;?)$/;
const RUST_USE =
  /^((?:pub(?:\s*\([^)]*\))?\s+)?use\s+)[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*(::\{.*|::\*\s*;?|::[A-Za-z_]\w*(?:\s+as\s+[A-Za-z_]\w*)?\s*;?)$/;

// The line with its module path replaced by `PATH`, or null for a non-import line.
export function maskModulePath(text) {
  const line = text.trim();
  if (/^(?:\/\/|\/\*|\*)/.test(line)) return null;
  for (const rule of [DYNAMIC, SIDE_EFFECT, FROM_TAIL]) {
    const match = line.match(rule);
    if (match) return `${match[1]}PATH${match[3]}`;
  }
  const use = line.match(RUST_USE);
  return use ? `${use[1]}PATH${use[2]}` : null;
}

// The `name as alias` pairs of a line, sorted: another alias is another line.
export function aliasKey(text) {
  const pairs = [...text.matchAll(/\b([A-Za-z_]\w*)\s+as\s+([A-Za-z_]\w*)/g)];
  return pairs
    .map((pair) => `${pair[1]}>${pair[2]}`)
    .sort()
    .join("\0");
}
export function codeTokens(text) {
  let out = "";
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (quote) {
      if (c === "\\") {
        i += 1;
        continue;
      }
      if (c === quote) quote = "";
      continue;
    }
    if (c === "/" && next === "/") break;
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      quote = c;
      continue;
    }
    out += c;
  }
  const ids = out.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  const skip = new Set(["pub", "crate", "super", "export", "in"]);
  return ids.filter((id) => !skip.has(id)).join("\0");
}

function fileName(file) {
  const index = file.lastIndexOf("/");
  return index === -1 ? file : file.slice(index + 1);
}
export function parentDir(file) {
  const index = file.lastIndexOf("/");
  return index === -1 ? "" : file.slice(0, index);
}
export function stemOf(file) {
  const base = fileName(file);
  const dot = base.lastIndexOf(".");
  return dot === -1 ? base : base.slice(0, dot);
}
export function joinPath(dir, name) {
  return dir === "" ? name : `${dir}/${name}`;
}
export function isModRoot(file) {
  const stem = stemOf(file);
  return stem === "lib" || stem === "main" || stem === "mod";
}
export function moduleFiles(fromFile, name) {
  if (isModRoot(fromFile)) {
    const dir = parentDir(fromFile);
    return [joinPath(dir, `${name}.rs`), joinPath(dir, `${name}/mod.rs`)];
  }
  return [joinPath(joinPath(parentDir(fromFile), stemOf(fromFile)), `${name}.rs`)];
}
export function isChildModule(former, dest) {
  const root = isModRoot(former) ? parentDir(former) : joinPath(parentDir(former), stemOf(former));
  const prefix = root === "" ? "" : `${root}/`;
  return dest !== former && dest.startsWith(prefix);
}
// private 0, pub(self) 1, pub(in path) 2, pub(super) 3, pub(crate) 4, pub 5.
// Dropping export is narrower. Glue for an added import is added lines only.
export function visRank(text) {
  const line = text.trim();
  if (/^export\b/.test(line)) return 5;
  if (/^pub\s*\(\s*self\s*\)/.test(line)) return 1;
  if (/^pub\s*\(\s*in\s+/.test(line)) return 2;
  if (/^pub\s*\(\s*super\s*\)/.test(line)) return 3;
  if (/^pub\s*\(\s*crate\s*\)/.test(line)) return 4;
  if (/^pub\b/.test(line)) return 5;
  return 0;
}
function stripVis(text) {
  return text
    .trim()
    .replace(/^export\s+(?:default\s+)?/, "")
    .replace(/^pub\s*\(\s*in\s+[^)]*\)\s+/, "")
    .replace(/^pub\s*\(\s*(?:crate|super|self)\s*\)\s+/, "")
    .replace(/^pub\s+/, "");
}
export function declaredName(text) {
  const match = stripVis(text).match(
    /^(?:async\s+)?(?:unsafe\s+)?(?:fn|struct|enum|trait|type|const|static|class|interface|function)\s+([A-Za-z_][A-Za-z0-9_]*)/,
  );
  return match ? match[1] : null;
}
export function declKey(text) {
  const name = declaredName(text);
  if (!name) return null;
  return `${name}\0${normalize(stripVis(text))}`;
}
export function parseTsImport(text) {
  const line = text.trim();
  const side = line.match(/^import\s+["']([^"']+)["']\s*;?$/);
  if (side) return { names: [], spec: side[1] ?? "" };
  const named = line.match(/^import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["']([^"']+)["']\s*;?$/);
  if (named) {
    const names = (named[1] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .map((part) => {
        const alias = part.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+as\s+[A-Za-z_][A-Za-z0-9_]*$/);
        return alias ? (alias[1] ?? part) : part;
      });
    return { names, spec: named[2] ?? "" };
  }
  const def = line.match(/^import\s+([A-Za-z_][A-Za-z0-9_]*)\s+from\s+["']([^"']+)["']\s*;?$/);
  if (def) return { names: [def[1] ?? ""], spec: def[2] ?? "" };
  return null;
}
export function nameKey(names) {
  return names.slice().sort().join("\0");
}
// A JavaScript specifier of a TypeScript file also names its twin: `./x.js` is `x.ts` or `x.tsx`.
const TWINS = new Map([
  [".js", [".ts", ".tsx"]],
  [".jsx", [".tsx"]],
  [".mjs", [".mts"]],
  [".cjs", [".cts"]],
]);
export function specifierFiles(fromFile, spec) {
  if (!spec.startsWith(".")) return [];
  const parts = [];
  for (const part of `${parentDir(fromFile)}/${spec}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  const joined = parts.join("/");
  const dot = joined.lastIndexOf(".");
  const twins = TWINS.get(joined.slice(dot));
  if (twins !== undefined) return [joined, ...twins.map((ext) => `${joined.slice(0, dot)}${ext}`)];
  if (/\.(?:tsx|ts|jsx|js|mjs|cjs|mts|cts)$/.test(joined)) return [joined];
  return [".ts", ".tsx", ".js", ".jsx", ".mjs"].map((ext) => `${joined}${ext}`);
}
export function parseRustUse(text) {
  const match = text.trim().match(/^(?:pub(?:\s*\([^)]*\))?\s+)?use\s+([^;]+);?$/);
  if (!match) return null;
  const body = (match[1] ?? "").trim();
  const brace = body.match(/^([A-Za-z_][A-Za-z0-9_]*)::\{([^}]+)\}$/);
  if (brace) {
    const names = (brace[2] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .map((part) => part.split(/\s+as\s+/)[0] ?? part);
    return { module: brace[1] ?? "", names };
  }
  const single = body.match(/^([A-Za-z_][A-Za-z0-9_]*)::([A-Za-z_][A-Za-z0-9_]*)$/);
  if (!single) return null;
  return { module: single[1] ?? "", names: [single[2] ?? ""] };
}
export function parseMod(text) {
  const match = text.trim().match(/^(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;$/);
  return match ? (match[1] ?? null) : null;
}
export function parseModOpen(text) {
  const match = text.trim().match(/^(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{$/);
  return match ? (match[1] ?? null) : null;
}
export function markGlue(line) {
  line.used = true;
  line.kind = "glue";
}
export function touchesMove(file, lines) {
  for (const line of lines) {
    if (line.kind !== "moved" || line.match === null) continue;
    if (line.file === file || line.match.file === file) return true;
  }
  return false;
}
export function tsFile(file) {
  return /\.(?:tsx|ts|jsx|js|mjs|cjs|mts|cts)$/.test(file);
}
