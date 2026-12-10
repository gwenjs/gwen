/**
 * A callee imported from an engine entry (`#gwen/<x>`) is the callee of its target
 * (`@gwenjs/core/<x>`). Bare `#gwen` keeps its virtual meaning.
 */

import { describe, expect, it } from "vitest";
import type { AutoImport } from "@gwenjs/kit";
import { probeCallees, readCalleeRecords, runPipeline } from "./helpers.js";

const PAIRS = [
  ["#gwen/core", "@gwenjs/core", "defineComponent"],
  ["#gwen/system", "@gwenjs/core/system", "defineSystem"],
  ["#gwen/actor", "@gwenjs/core/actor", "defineActor"],
  ["#gwen/scene", "@gwenjs/core/scene", "defineScene"],
  ["#gwen/tween", "@gwenjs/core/tween", "useTween"],
] as const;

async function calleesOf(source: string, name: string, autoImports: readonly AutoImport[] = []) {
  const code = `import { ${name} } from "${source}";\nexport const x = ${name}(() => 1);\n`;
  await runPipeline(code, { units: [probeCallees], autoImports });
  return readCalleeRecords();
}

describe("engine entry identity", () => {
  it.each(PAIRS)("a callee from %s is the callee from %s", async (entry, target, name) => {
    const viaTarget = await calleesOf(target, name);
    expect(viaTarget.map((record) => record.callee)).toEqual([name]);
    expect(await calleesOf(entry, name)).toEqual(viaTarget);
  });

  it("a callee from #gwen/system is the callee from the core subpath", async () => {
    const viaEntry = await calleesOf("#gwen/system", "defineSystem");
    expect(viaEntry).toEqual([{ callee: "defineSystem", call: "defineSystem(() => 1)" }]);
  });

  it("bare #gwen stays virtual: it resolves only through the auto-import list", async () => {
    expect(await calleesOf("#gwen", "defineSystem")).toEqual([]);
    const listed: readonly AutoImport[] = [{ name: "defineSystem", from: "@gwenjs/core/system" }];
    expect((await calleesOf("#gwen", "defineSystem", listed)).map((r) => r.callee)).toEqual([
      "defineSystem",
    ]);
  });
});
