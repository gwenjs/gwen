import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  allowedInSource,
  importSpecifiers,
  offenders,
  walkScripts,
} from "./helpers/import-scan.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("core-free docs-check", () => {
  it("every file under src imports no core path and no #gwen entry but the testing entry", () => {
    // Scanner samples: one per import form, then a string and a `#gwen/` sample.
    const bad = (text: string): string[] =>
      importSpecifiers(text).filter((s) => !allowedInSource(s));
    expect(bad('import { a } from "@gwenjs/core";')).toEqual(["@gwenjs/core"]);
    expect(bad('import type { A } from "@gwenjs/core/actor";')).toEqual(["@gwenjs/core/actor"]);
    expect(bad('const m = await import("@gwenjs/core/node");')).toEqual(["@gwenjs/core/node"]);
    expect(bad('export { a } from "@gwenjs/core";')).toEqual(["@gwenjs/core"]);
    expect(bad('const m = require("@gwenjs/core");')).toEqual(["@gwenjs/core"]);
    expect(bad('type E = import("@gwenjs/core").GwenEngine;')).toEqual(["@gwenjs/core"]);
    expect(bad('import { a } from "@gwenjs/core/testing";')).toEqual([]);
    expect(bad('const s = "@gwenjs/core";')).toEqual([]);
    expect(bad('import { a } from "#gwen/core";')).toEqual(["#gwen/core"]);

    const files = walkScripts(path.join(packageRoot, "src"), () => false);
    expect(files.length).toBeGreaterThan(0);
    expect(offenders(files, allowedInSource)).toEqual([]);
  });
});
