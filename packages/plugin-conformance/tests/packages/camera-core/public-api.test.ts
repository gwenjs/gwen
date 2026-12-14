import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkSnapshot } from "@gwenjs/plugin-conformance";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "camera-core",
);
const manifest = JSON.parse(readFileSync(path.join(pkgRoot, "package.json"), "utf8")) as {
  name: string;
};
const snapshot: { ".": { types: string[] } } = JSON.parse(
  readFileSync(path.join(pkgRoot, "public-api.snap.json"), "utf8"),
);

describe(`${manifest.name} public API`, () => {
  it("lists CameraState among the type names of public-api.snap.json", () => {
    expect(snapshot["."].types).toContain("CameraState");
  });

  it("value names match public-api.snap.json", async () => {
    const report = await checkSnapshot(pkgRoot);
    expect(report.findings.map((finding) => `${finding.code} ${finding.message}`)).toEqual([]);
  });
});
