import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { GwenError } from "@gwenjs/schema";

/** One cited Rust fact. `dir` is the path the caller passed, not rewritten. */
export type RustPin = {
  dir: string;
  symbol?: string;
  text?: string;
};

/**
 * `files` are relative to `dir`, `/`-separated, sorted.
 * `count` is the number of matching lines that are not comments.
 */
export type PinResult = {
  files: string[];
  count: number;
};

/** One `.rs` file. `path` is relative to `dir`, `/`-separated. */
export type RustFile = {
  path: string;
  text: string;
};

const COMMENT = /^\s*(?:\/\/|\/\*|\*)/;

function isComment(line: string): boolean {
  return COMMENT.test(line);
}

/** A declaration of `symbol` on one line. The same rule as the old per-file `declares`. */
function lineDeclares(line: string, symbol: string): boolean {
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const keyword = new RegExp(
    `\\b(?:function|const|let|class|interface|type|enum|fn|struct)\\s+${escaped}\\b`,
  );
  const member = new RegExp(`^\\s*${escaped}\\s*(?::|\\{|\\(|,)`);
  return keyword.test(line) || member.test(line);
}

function pinKind(pin: RustPin): { symbol: string } | { text: string } {
  const symbol = pin.symbol;
  const text = pin.text;
  if ((symbol === undefined) === (text === undefined)) {
    throw new GwenError("DOCS:RUST_PIN", "a rust pin needs exactly one of symbol or text");
  }
  if (symbol !== undefined) return { symbol };
  return { text: text ?? "" };
}

/** Every `.rs` file under `dir`, child directories included, sorted by `path`. */
export function readRustFiles(dir: string): RustFile[] {
  const out: RustFile[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const full = path.join(current, name);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (!name.endsWith(".rs")) continue;
      out.push({
        path: path.relative(dir, full).split(path.sep).join("/"),
        text: readFileSync(full, "utf8"),
      });
    }
  };
  walk(dir);
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

/** Declaring lines of `symbol`, or non-comment lines that hold `text`, under `dir`. */
export function findRustPin(pin: RustPin): PinResult {
  const kind = pinKind(pin);
  const files: string[] = [];
  let count = 0;
  for (const file of readRustFiles(pin.dir)) {
    let hits = 0;
    for (const line of file.text.split(/\r?\n/)) {
      if (isComment(line)) continue;
      const hit = "symbol" in kind ? lineDeclares(line, kind.symbol) : line.includes(kind.text);
      if (hit) hits += 1;
    }
    if (hits === 0) continue;
    files.push(file.path);
    count += hits;
  }
  return { files, count };
}

/** The pin result, or an error that names `dir` and the missing symbol or text. */
export function assertRustPin(pin: RustPin): PinResult {
  const found = findRustPin(pin);
  if (found.files.length > 0) return found;
  if (pin.symbol !== undefined && pin.text === undefined) {
    throw new GwenError("DOCS:RUST_PIN", `${pin.dir} declares no ${pin.symbol}`);
  }
  throw new GwenError("DOCS:RUST_PIN", `${pin.dir} holds no text ${pin.text ?? ""}`);
}
