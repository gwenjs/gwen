import path from "node:path";
import ts from "typescript";
import type { Fence } from "../../src/fences.js";
import { needsFullCheck } from "../../src/file-diagnostics.js";

export interface FenceGroup {
  name: string;
  fences: Fence[];
}

/** Whether a fence declares types that other fences see, so its whole program is type-checked. */
function declaresShared(fence: Fence): boolean {
  const text = `${fence.code}\nexport {};\n`;
  return needsFullCheck(ts.createSourceFile("fence.ts", text, ts.ScriptTarget.ES2022, true));
}

/**
 * `fences` in at most two groups per directory: the pages with a fence that declares shared types,
 * and the other pages. A page is never cut, so its fences still see each other. The cheap groups
 * come first: the first compile of a test file also parses the libraries.
 */
export function fenceGroups(fences: readonly Fence[]): FenceGroup[] {
  const shared = new Set(fences.filter(declaresShared).map((fence) => fence.file));
  const plain = new Map<string, Fence[]>();
  const heavy = new Map<string, Fence[]>();
  for (const fence of fences) {
    const groups = shared.has(fence.file) ? heavy : plain;
    const dir = path.posix.dirname(fence.file);
    const own = groups.get(dir);
    if (own === undefined) groups.set(dir, [fence]);
    else own.push(fence);
  }
  return [
    ...[...plain].map(([dir, own]) => ({ name: `${dir}, pages with no shared type`, fences: own })),
    ...[...heavy].map(([dir, own]) => ({ name: `${dir}, pages with a shared type`, fences: own })),
  ];
}
