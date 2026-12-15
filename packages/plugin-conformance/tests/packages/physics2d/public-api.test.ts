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
  "physics2d",
);
const manifest = JSON.parse(readFileSync(path.join(pkgRoot, "package.json"), "utf8")) as {
  name: string;
};

// Findings the repository accepts for now, shared with scripts/public-api-types.mjs.
const known: unknown = JSON.parse(
  readFileSync(path.join(pkgRoot, "../../scripts/snapshot-known-findings.json"), "utf8"),
);

function knownFindings(name: string): string[] {
  if (typeof known !== "object" || known === null) return [];
  const list: unknown = Reflect.get(known, name);
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
}

describe(`${manifest.name} public API`, () => {
  it("finds its entry without a helper", () => {
    const entry =
      typeof known === "object" && known !== null
        ? Object.entries(known).find(([key]) => key === manifest.name)
        : undefined;
    expect(entry?.[1]).toEqual([
      'CONFORMANCE:PRIVATE_EXPORT value "_dispatchSensorEnter" of subpath "./internal" starts with "_"',
    ]);
  });

  it("value names match public-api.snap.json", async () => {
    const report = await checkSnapshot(pkgRoot);
    const actual = report.findings.map((finding) => `${finding.code} ${finding.message}`);
    expect(actual.sort()).toEqual(knownFindings(manifest.name).sort());
  });
});
