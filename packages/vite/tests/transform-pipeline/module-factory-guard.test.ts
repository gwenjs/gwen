import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import { createVariantGuard } from "../../src/transforms/variant-guard.js";
import { runPipeline } from "./helpers.js";

const BODY_2D =
  'import { useDynamicBody } from "@gwenjs/physics2d";\nexport const b = useDynamicBody;\n';
const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-module-factory-guard-")));
const pkg = join(root, "node_modules", "@gwenjs", "physics2d");
mkdirSync(pkg, { recursive: true });
writeFileSync(
  join(pkg, "package.json"),
  JSON.stringify({ type: "module", exports: { ".": "./index.js", "./module": "./index.js" } }),
);
writeFileSync(
  join(pkg, "index.js"),
  'export const useDynamicBody = () => 0;\nexport default { meta: { name: "@gwenjs/physics2d", coreBuild: { id: "physics2d" } }, setup() {} };\n',
);
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

it("a value entry declares its package for the guard", async () => {
  const physics = defineGwenModule({ meta: { name: "@gwenjs/physics2d" }, setup() {} });
  const other = defineGwenModule({ meta: { name: "@gwenjs/other" }, setup() {} });
  expect(typeof physics).toBe("function");
  const id = join(root, "src", "a.ts");

  const declared = createVariantGuard({
    root,
    variant: "physics2d",
    declaredModules: [physics({})],
  });
  await expect(runPipeline(BODY_2D, { id, root, units: [declared] })).resolves.toBeNull();

  const bare = createVariantGuard({ root, variant: "physics2d", declaredModules: [physics] });
  await expect(runPipeline(BODY_2D, { id, root, units: [bare] })).resolves.toBeNull();

  const undeclared = createVariantGuard({
    root,
    variant: "physics2d",
    declaredModules: [other({})],
  });
  await expect(runPipeline(BODY_2D, { id, root, units: [undeclared] })).rejects.toMatchObject({
    code: "VITE:VARIANT_REQUIRED",
    loc: { line: 1 },
  });
});
