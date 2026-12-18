/** `gwen:hmr-accept` on zone files: a `defineZone` export is a hot boundary of kind `zone`. */
import { describe, expect, it } from "vitest";
import { hmrAccept } from "../src/transforms/hmr-accept.js";
import { runPipeline } from "./transform-pipeline/helpers.js";

const IMPORT = `import { defineZone } from "@gwenjs/core/zone";\n`;
const DEFINE = `defineZone("Forest", { area: { x: 0, y: 0, width: 1, height: 1 }, setup() {} })`;

async function inject(code: string): Promise<string> {
  const out = await runPipeline(code, { units: [hmrAccept()], id: "/src/zones/forest.ts" });
  return out?.code ?? code;
}

describe("zone files", () => {
  it("defineZone exports get kind zone", async () => {
    const named = await inject(`${IMPORT}export const Forest = ${DEFINE};\n`);
    const byDefault = await inject(`${IMPORT}export default ${DEFINE};\n`);
    const withType = await inject(
      `${IMPORT}export const Forest = ${DEFINE};\nexport type Mode = "a";\n`,
    );
    const typeOnly = await inject(`export type Mode = "a";\n`);
    const plain = await inject(`export const limit = 3;\n`);
    expect({
      named: named.includes('Forest: ["zone", Forest]'),
      byDefault: byDefault.includes('default: ["zone", __gwenDefault]'),
      withType: withType.includes('Forest: ["zone", Forest]'),
      typeOnly: typeOnly.includes("import.meta.hot"),
      plain: plain.includes("import.meta.hot"),
    }).toEqual({ named: true, byDefault: true, withType: true, typeOnly: false, plain: false });
  });
});
