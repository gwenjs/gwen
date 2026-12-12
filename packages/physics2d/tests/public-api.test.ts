import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(path.join(pkgRoot, "package.json"), "utf8")) as {
  name: string;
};

describe(`${manifest.name} public API`, () => {
  it("the removed 2D names are not public types or values", () => {
    const snapshot = JSON.parse(
      readFileSync(path.join(pkgRoot, "public-api.snap.json"), "utf8"),
    ) as {
      ".": { types: string[]; values: string[] };
    };
    const root = snapshot["."];
    const exported = new Set([...root.types, ...root.values]);
    const removed = [
      "RigidBodyType",
      "BODY_TYPE",
      "PhysicsQualityPreset",
      "PHYSICS_QUALITY_PRESET_CODE",
      "ContactEvent",
    ];
    expect(removed.filter((name) => exported.has(name))).toEqual([]);
    expect(["BodyKind", "QualityPreset"].filter((name) => !exported.has(name))).toEqual([]);
  });
});
