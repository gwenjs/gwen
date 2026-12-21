import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const snapshot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../public-api.snap.json",
);

describe("physics3d public api snapshot", () => {
  it("the physics3d snapshot lists no Physics3DPrefabExtension", () => {
    expect(readFileSync(snapshot, "utf8")).not.toContain("Physics3DPrefabExtension");
  });
});
