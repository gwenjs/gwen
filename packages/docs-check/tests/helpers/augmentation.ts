/** The contract interfaces whose only augmentation target is `@gwenjs/schema`. */
export const CONTRACTS = [
  "GwenRuntimeHooks",
  "GwenProvides",
  "GwenModuleOptions",
  "GwenPrefabExtensions",
  "GwenSceneExtensions",
  "GwenUIExtensions",
];

const WRONG_BLOCK = /declare\s+module\s+['"]@gwenjs\/(?:core|app)['"]\s*\{/g;
const CONTRACT_DECLARATION = new RegExp(`interface\\s+(?:${CONTRACTS.join("|")})\\b`);
const JSDOC = /\/\*\*[\s\S]*?\*\//g;

/** Index of the `}` that closes the `{` at `open`, or -1. */
export function matchBrace(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    if (code[i] === "{") depth += 1;
    else if (code[i] === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 1-based line (inside `code`) of each `declare module "@gwenjs/core|app"` block that declares a contract. */
export function wrongBlockLines(code: string): number[] {
  const lines: number[] = [];
  const pattern = new RegExp(WRONG_BLOCK.source, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(code)) !== null) {
    const open = match.index + match[0].length - 1;
    const close = matchBrace(code, open);
    const body = code.slice(open, close === -1 ? undefined : close);
    if (!CONTRACT_DECLARATION.test(body)) continue;
    lines.push(code.slice(0, match.index).split("\n").length);
  }
  return lines;
}

/** `file:line` of each wrong-target contract augmentation written inside a `/** ... *\/` comment. */
export function jsdocHits(source: string, file: string): string[] {
  const hits: string[] = [];
  const pattern = new RegExp(JSDOC.source, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const start = source.slice(0, match.index).split("\n").length;
    const text = match[0]
      .split("\n")
      .map((line) => line.replace(/^\s*\* ?/, ""))
      .join("\n");
    for (const line of wrongBlockLines(text)) hits.push(`${file}:${start + line - 1}`);
  }
  return hits;
}
