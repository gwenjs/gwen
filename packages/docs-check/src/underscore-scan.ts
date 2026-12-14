import { readdirSync } from "node:fs";
import path from "node:path";
import { isDirectory, repoRoot } from "./deprecated-walker.js";
import { extractFences } from "./fences.js";

const SKIP_DIR = new Set(["superpowers", "node_modules", ".vitepress"]);

/** An identifier receiver other than a bare `this`, then a field whose name starts with one underscore. */
const UNDERSCORE_FIELD = /(?<![\w$])(?!this\._)[A-Za-z$][\w$]*\._[A-Za-z]\w*/;

/** A name that starts with `_` and starts an identifier: `x._f`, `_f(` and a bare `_f` all match. */
const UNDERSCORE_NAME = /(?<![A-Za-z0-9_$<>])_[A-Za-z]\w*/g;

/**
 * Underscore names a guide may still write, each with the reason. Only these
 * five stay: engine-internal names that a guide must show as they are.
 */
export const ALLOWLIST: Readonly<Record<string, string>> = {
  _bridge: "the WASM bridge name in the engine-internals guide",
  _col: "a short column-name prefix in the physics3d buffer layout",
  _collision: "a collision buffer name in the physics3d layout",
  _phys: "a physics buffer name in the physics3d layout",
  _gwen_c: "the exported WASM symbol family `_gwen_c0`, `_gwen_c<N>`",
};

/** True when `name` is one of the allowlist keys. `_gwen_c` also covers `_gwen_c` plus digits. */
function isAllowed(name: string): boolean {
  if (/^_gwen_c\d*$/.test(name)) return Object.hasOwn(ALLOWLIST, "_gwen_c");
  return Object.hasOwn(ALLOWLIST, name);
}

export interface UnderscoreToken {
  /** 1-based line. */
  line: number;
  /** The name that starts with `_`, or `receiver._field` for the fence member rule. */
  text: string;
  allowed: boolean;
}

function proseLines(markdown: string, file: string): Map<number, string> {
  const lines = markdown.split(/\r?\n/);
  const lineOf = new Map<number, string>();
  lines.forEach((text, index) => lineOf.set(index + 1, text));
  for (const fence of extractFences(markdown, file)) {
    const end = closingLine(lines, fence.line);
    for (let at = fence.line; at <= end; at += 1) lineOf.delete(at);
  }
  return lineOf;
}

/** 1-based line of the fence that closes the one opened on `openLine`; an empty body is zero lines. */
function closingLine(lines: string[], openLine: number): number {
  const open = /^([ ]*)(`{3,}|~{3,})/.exec(lines[openLine - 1] ?? "");
  const indent = open?.[1]?.length ?? 0;
  const marker = open?.[2] ?? "```";
  for (let at = openLine; at < lines.length; at += 1) {
    const close = /^([ ]*)(`+|~+)\s*$/.exec(lines[at] ?? "");
    const run = close?.[2] ?? "";
    const spaces = close?.[1]?.length ?? 0;
    if (spaces <= indent && run[0] === marker[0] && run.length >= marker.length) return at + 1;
  }
  return openLine;
}

function commentOf(text: string): string {
  const at = text.search(/(?<!:)\/\//);
  return at === -1 ? "" : text.slice(at);
}

function namesIn(text: string): string[] {
  return [...text.matchAll(UNDERSCORE_NAME)].map((match) => match[0]);
}

/** `file:line receiver._field` for each underscore field a ts fence of `markdown` reads or assigns. */
export function fenceFieldHits(markdown: string, file: string): string[] {
  const hits: string[] = [];
  for (const fence of extractFences(markdown, file)) {
    if (fence.language !== "ts" && fence.language !== "typescript") continue;
    fence.code.split("\n").forEach((text, index) => {
      const match = UNDERSCORE_FIELD.exec(text);
      if (match) hits.push(`${file}:${fence.line + 1 + index} ${match[0]}`);
    });
  }
  return hits;
}

/** Every underscore token of `markdown`, allowed or not. */
export function underscoreTokens(markdown: string, file: string): UnderscoreToken[] {
  const tokens: UnderscoreToken[] = [];
  for (const [line, text] of proseLines(markdown, file)) {
    for (const name of namesIn(text)) tokens.push({ line, text: name, allowed: isAllowed(name) });
  }
  for (const fence of extractFences(markdown, file)) {
    if (fence.language !== "ts" && fence.language !== "typescript") continue;
    fence.code.split("\n").forEach((text, index) => {
      const line = fence.line + 1 + index;
      for (const name of namesIn(commentOf(text))) {
        tokens.push({ line, text: name, allowed: isAllowed(name) });
      }
    });
  }
  return tokens;
}

/** `file:line name` for each underscore name of `markdown` the allowlist does not permit. */
export function underscoreHits(markdown: string, file: string): string[] {
  const names = underscoreTokens(markdown, file)
    .filter((token) => !token.allowed)
    .map((token) => `${file}:${token.line} ${token.text}`);
  return [...fenceFieldHits(markdown, file), ...names];
}

function walk(dir: string, out: string[], skipFr: boolean): void {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIR.has(name)) continue;
    const full = path.join(dir, name);
    if (isDirectory(full)) {
      if (skipFr && full === path.join(repoRoot, "docs", "fr")) continue;
      walk(full, out, skipFr);
    } else if (name.endsWith(".md")) out.push(full);
  }
}

/** The guides under `docs/`: the EN ones (outside `docs/fr`) or the FR ones (`docs/fr`). */
export function docsGuideFiles(language: "en" | "fr"): string[] {
  const out: string[] = [];
  if (language === "en") walk(path.join(repoRoot, "docs"), out, true);
  else walk(path.join(repoRoot, "docs", "fr"), out, false);
  return out;
}
