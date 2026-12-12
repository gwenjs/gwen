import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "renderer-core",
);

describe("framework conformance", () => {
  it("manifest passes framework", async () => {
    const report = await checkPluginPackage({ root, profile: "framework" });
    expect(report.checks).toEqual(["peers"]);
    expect(report.findings).toEqual([]);
  });
});
