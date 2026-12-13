import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Helpers of the `forbidden-name` rule: which hits of the name a file may keep. A file keeps a hit
// when it declares the name, or when the hit sits in the signature of an exported declaration
// the rule lists in `expose`.

const PART = /[A-Za-z0-9_$]/;
const MODIFIERS = new Set(["default", "declare", "async", "abstract"]);
const STATEMENT = new Set([
  "export",
  "import",
  "const",
  "let",
  "var",
  "function",
  "class",
  "interface",
  "type",
  "declare",
  "enum",
  "namespace",
]);
const OPEN = { "(": ")", "[": "]", "{": "}" };

/** Index of the first character after the whitespace and comments that start at `i`. */
function skipTrivia(text, i) {
  let at = i;
  while (at < text.length) {
    if (/\s/.test(text[at])) at += 1;
    else if (text[at] === "/" && text[at + 1] === "/") {
      while (at < text.length && text[at] !== "\n") at += 1;
    } else if (text[at] === "/" && text[at + 1] === "*") {
      const close = text.indexOf("*/", at + 2);
      at = close < 0 ? text.length : close + 2;
    } else break;
  }
  return at;
}

/** Index after the string or template literal that starts at `i`. */
function skipLiteral(text, i) {
  const quote = text[i];
  let at = i + 1;
  while (at < text.length && text[at] !== quote) at += text[at] === "\\" ? 2 : 1;
  return Math.min(text.length, at + 1);
}

/** Index after the bracket pair that opens at `i`: `(`, `[`, `{` or the angle of a generic. */
function skipBalanced(text, i) {
  const open = text[i];
  const close = open === "<" ? ">" : OPEN[open];
  let depth = 0;
  let at = i;
  while (at < text.length) {
    const ch = text[at];
    if (ch === "'" || ch === '"' || ch === "`") at = skipLiteral(text, at);
    else if (ch === "/" && (text[at + 1] === "/" || text[at + 1] === "*")) {
      at = skipTrivia(text, at);
    } else {
      if (ch === open) depth += 1;
      else if (ch === close && !(open === "<" && text[at - 1] === "=")) depth -= 1;
      at += 1;
      if (depth === 0) return at;
    }
  }
  return text.length;
}

function readWord(text, i) {
  let end = i;
  while (end < text.length && PART.test(text[end])) end += 1;
  return text.slice(i, end);
}

/** End of a function signature: the `{` of its body, or the `;` of an overload. */
function functionEnd(text, from) {
  let at = skipTrivia(text, from);
  if (text[at] === "<") at = skipBalanced(text, at);
  at = skipTrivia(text, at);
  if (text[at] !== "(") return -1;
  at = skipBalanced(text, at);
  let prev = ")";
  while (at < text.length) {
    const j = skipTrivia(text, at);
    const ch = text[j];
    if (ch === undefined) return text.length;
    if (ch === "{") {
      if (!":|&<,(".includes(prev)) return j;
      at = skipBalanced(text, j);
      prev = "}";
    } else if (ch === ";") return j;
    else if (ch === "(" || ch === "[" || ch === "<") {
      at = skipBalanced(text, j);
      prev = ch === "<" ? ">" : OPEN[ch];
    } else if (ch === "'" || ch === '"' || ch === "`") {
      at = skipLiteral(text, j);
      prev = '"';
    } else {
      // After `=>` a `{` opens an object type, not a body.
      prev = ch === ">" && text[j - 1] === "=" ? ":" : ch;
      at = j + 1;
    }
  }
  return text.length;
}

/** End of an interface: the `}` that closes its body. */
function interfaceEnd(text, from) {
  let at = from;
  while (at < text.length) {
    const j = skipTrivia(text, at);
    if (text[j] === "{") return skipBalanced(text, j);
    at = text[j] === "<" ? skipBalanced(text, j) : j + 1;
  }
  return text.length;
}

/** End of a type alias: its `;`, or the line before the next statement. */
function aliasEnd(text, from) {
  let at = from;
  while (at < text.length) {
    const j = skipTrivia(text, at);
    const ch = text[j];
    if (ch === undefined) return text.length;
    if (ch === ";") return j + 1;
    if (STATEMENT.has(readWord(text, j)) && text.slice(at, j).includes("\n")) return at;
    if (ch === "{" || ch === "(" || ch === "[" || ch === "<") at = skipBalanced(text, j);
    else if (ch === "'" || ch === '"' || ch === "`") at = skipLiteral(text, j);
    else at = j + 1;
  }
  return text.length;
}

/**
 * The spans `[start, end)` of the exported declarations of the exposed names:
 * a function runs from `export` to the `{` of its body, an interface or a type alias covers the
 * whole declaration. A const arrow, a class and a declaration that is not exported have no span.
 */
export function exposedSpans(text, words, expose) {
  const spans = [];
  for (const word of words) {
    if (word.name !== "export") continue;
    let at = skipTrivia(text, word.end);
    let kind = readWord(text, at);
    while (MODIFIERS.has(kind)) {
      at = skipTrivia(text, at + kind.length);
      kind = readWord(text, at);
    }
    if (kind !== "function" && kind !== "interface" && kind !== "type") continue;
    at = skipTrivia(text, at + kind.length);
    const name = readWord(text, at);
    if (!expose.includes(name)) continue;
    const after = skipTrivia(text, at + name.length);
    const next = text[after];
    let end = -1;
    if (kind === "function" && (next === "(" || next === "<")) end = functionEnd(text, after);
    else if (
      kind === "interface" &&
      (next === "{" || next === "<" || /^extends\b/.test(text.slice(after)))
    )
      end = interfaceEnd(text, after);
    else if (kind === "type" && (next === "=" || next === "<")) end = aliasEnd(text, after);
    if (end >= 0) spans.push([word.start, end]);
  }
  return spans;
}

/** The spans of the `import ... from "x"` statements of the text. */
export function importSpans(text, words) {
  const spans = [];
  for (const word of words) {
    if (word.name !== "import") continue;
    let at = word.end;
    for (;;) {
      const j = skipTrivia(text, at);
      const ch = text[j];
      if (ch === "{" || ch === "}" || ch === "," || ch === "*") at = j + 1;
      else if (ch !== undefined && PART.test(ch)) {
        const name = readWord(text, j);
        at = j + name.length;
        if (name !== "from") continue;
        const k = skipTrivia(text, at);
        if (text[k] === '"' || text[k] === "'") spans.push([word.start, skipLiteral(text, k)]);
        break;
      } else break;
    }
  }
  return spans;
}

/** True when the text declares `name` as an interface, a type alias or a class. */
export function declaresName(text, words, name) {
  for (const word of words) {
    if (word.name !== name) continue;
    const before = /(?:^|[^A-Za-z0-9_$])(interface|type|class)\s+$/.exec(text.slice(0, word.start));
    if (before === null) continue;
    const at = skipTrivia(text, word.end);
    const rest = text.slice(at);
    if (before[1] === "type" ? /^[=<]/.test(rest) : /^(?:[{<]|extends\b|implements\b)/.test(rest))
      return true;
  }
  return false;
}

function listed(snapshot, name) {
  if (snapshot === null || typeof snapshot !== "object") return false;
  return Object.values(snapshot).some(
    (entry) =>
      entry !== null &&
      typeof entry === "object" &&
      ["values", "types"].some((key) => Array.isArray(entry[key]) && entry[key].includes(name)),
  );
}

/** Faults of the `public` and `expose` fields of a `forbidden-name` rule, without the `rule <id>: ` prefix. */
export function exposeFaults(root, rule) {
  const lines = [];
  const hasExpose = Object.hasOwn(rule, "expose");
  const hasPublic = Object.hasOwn(rule, "public");
  const names = rule.expose;
  const exposeOk =
    Array.isArray(names) &&
    names.length > 0 &&
    names.every((item) => typeof item === "string" && item !== "");
  if (hasExpose && !exposeOk) lines.push("expose must be a non-empty array of names");
  const path = rule.public;
  const publicOk = typeof path === "string" && path !== "";
  if (hasPublic && !publicOk) lines.push("public must be a file path");
  if (hasPublic && !hasExpose) lines.push("public needs expose");
  if (hasExpose && !hasPublic) lines.push("expose needs public");
  if (!(exposeOk && publicOk)) return lines;
  const file = join(root, path);
  if (!existsSync(file)) return [`public ${path} is not readable`];
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return [
      error instanceof SyntaxError
        ? `public ${path} is not valid JSON`
        : `public ${path} is not readable`,
    ];
  }
  for (const name of names)
    if (!listed(snapshot, name)) lines.push(`public ${path} does not list ${name}`);
  return lines;
}
