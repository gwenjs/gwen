import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const snapshot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../public-api.snap.json",
);

describe("physics2d public api snapshot", () => {
  it("the physics2d snapshot lists no Physics2DPrefabExtension", () => {
    expect(readFileSync(snapshot, "utf8")).not.toContain("Physics2DPrefabExtension");
  });
});
