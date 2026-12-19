import { extractFences } from "./fences.js";

/**
 * Collapse a signature to one line: no `export`, no `;`, one space between tokens,
 * no space after `(` or before `)`, no trailing comma.
 */
export function normalizeSignature(text: string): string {
  return text
    .replace(/;/g, " ")
    .replace(/\bexport\s+/g, "")
    .replace(/\s+/g, " ")
    .replace(/\(\s+/g, "(")
    .replace(/,?\s+\)/g, ")")
    .trim();
}

/** Index of the character that closes the bracket opened just before `from`, or -1. */
function closingIndex(text: string, from: number, open: string, close: string): number {
  let depth = 1;
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if (char === open) depth += 1;
    else if (char === close && !(close === ">" && text[index - 1] === "=")) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * The overload headers of a function in a TypeScript source, in source order.
 * Each one is normalized (see {@link normalizeSignature}). The implementation
 * signature, the one with a body, is left out.
 */
export function overloadHeaders(source: string, name: string): string[] {
  const headers: string[] = [];
  const start = new RegExp(`export\\s+function\\s+${name}\\b`, "g");
  for (let match = start.exec(source); match !== null; match = start.exec(source)) {
    let depth = 0;
    for (let index = match.index; index < source.length; index += 1) {
      const char = source[index];
      if (char === "(" || char === "[" || char === "{") {
        if (char === "{" && depth === 0) break;
        depth += 1;
      } else if (char === ")" || char === "]" || char === "}") depth -= 1;
      else if (char === ";" && depth === 0) {
        headers.push(normalizeSignature(source.slice(match.index, index)));
        break;
      }
    }
  }
  return headers;
}

const LOOSE_DEFAULT = /^(?:void|unknown)$/;
const DECLARATIONS = [
  /\bfunction\s+((?:define|use)[A-Z0-9_$]\w*)\s*</g,
  /\b(?:const|let|var)\s+((?:define|use)[A-Z0-9_$]\w*)\s*=\s*(?:async\s+)?</g,
];

/** Split a generic parameter list at its top-level commas. */
function splitParameters(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let index = 0; index < list.length; index += 1) {
    const char = list[index];
    if ("<([{".includes(char ?? "")) depth += 1;
    else if (")]}".includes(char ?? "")) depth -= 1;
    else if (char === ">" && list[index - 1] !== "=") depth -= 1;
    else if (char === "," && depth === 0) {
      parts.push(list.slice(from, index));
      from = index + 1;
    }
  }
  parts.push(list.slice(from));
  return parts;
}

/** The default type of one generic parameter, or null when it has none. */
function defaultOf(parameter: string): string | null {
  let depth = 0;
  for (let index = 0; index < parameter.length; index += 1) {
    const char = parameter[index];
    if ("<([{".includes(char ?? "")) depth += 1;
    else if (")]}".includes(char ?? "")) depth -= 1;
    else if (char === ">" && parameter[index - 1] !== "=") depth -= 1;
    else if (char === "=" && depth === 0 && parameter[index + 1] !== ">") {
      return parameter.slice(index + 1).trim();
    }
  }
  return null;
}

function hasLooseDefault(code: string): boolean {
  for (const pattern of DECLARATIONS) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(code); match !== null; match = pattern.exec(code)) {
      const from = match.index + match[0].length;
      const end = closingIndex(code, from, "<", ">");
      if (end === -1) continue;
      const loose = splitParameters(code.slice(from, end)).some((parameter) => {
        const fallback = defaultOf(parameter);
        return fallback !== null && LOOSE_DEFAULT.test(fallback);
      });
      if (loose) return true;
    }
  }
  return false;
}

/**
 * Report every `ts` / `typescript` fence of a markdown page that gives a `define*` or
 * `use*` function a generic default of `void` or `unknown`.
 * Each entry is `file:line`, the line of the opening fence.
 */
export function findLooseGenericDefaults(markdown: string, file: string): string[] {
  return extractFences(markdown, file)
    .filter((fence) => fence.language === "ts" || fence.language === "typescript")
    .filter((fence) => hasLooseDefault(fence.code))
    .map((fence) => `${fence.file}:${fence.line}`);
}
