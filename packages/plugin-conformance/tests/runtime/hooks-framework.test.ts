import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { GWEN_FRAMEWORK_HOOK_NAMESPACES } from "@gwenjs/schema";
import { ConformanceErrorCodes } from "@gwenjs/plugin-conformance";
import { runPluginConformance } from "@gwenjs/plugin-conformance/runtime";
import { findingsWithCode, spec } from "../helpers/runtime.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../fixtures/runtime/hooks-framework",
);

describe("runPluginConformance framework hooks", () => {
  it("ignores a runtime emit in each framework namespace", async () => {
    expect(GWEN_FRAMEWORK_HOOK_NAMESPACES).toHaveLength(4);
    const report = await runPluginConformance(
      spec({
        root,
        packageName: "@fixture/hooks-framework",
        factories: [{ export: "Plugin" }],
      }),
    );
    for (const namespace of GWEN_FRAMEWORK_HOOK_NAMESPACES) {
      const hits = report.findings.filter((finding) => finding.message.includes(`${namespace}:x`));
      expect(hits, `findings that name ${namespace}:x`).toEqual([]);
    }
    expect(findingsWithCode(report, ConformanceErrorCodes.HOOK_UNDECLARED)).toEqual([]);
  });
});
