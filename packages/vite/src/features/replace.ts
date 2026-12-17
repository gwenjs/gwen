import type { SourceMap } from "magic-string";

export function flagEdits(
  _id: string,
  _code: string,
  _defines: Readonly<Record<string, string>>,
): { code: string; map: SourceMap } | undefined {
  return undefined;
}
