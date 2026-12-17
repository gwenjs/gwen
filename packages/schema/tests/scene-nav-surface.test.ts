import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const snapshotPath = fileURLToPath(new URL("../public-api.snap.json", import.meta.url));

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function rootTypes(): readonly string[] {
  const snapshot: unknown = JSON.parse(readFileSync(snapshotPath, "utf8"));
  if (typeof snapshot !== "object" || snapshot === null || !("." in snapshot)) {
    throw new Error("public-api.snap.json has no root entry");
  }
  const root = snapshot["."];
  if (typeof root !== "object" || root === null || !("types" in root)) {
    throw new Error("root entry has no types list");
  }
  if (!isStringList(root.types)) throw new Error("root types is not a string list");
  return root.types;
}

describe("schema scene navigation surface", () => {
  it("the public API snapshot lists the navigation types", () => {
    const types = rootTypes();
    for (const name of [
      "GwenSceneNavigator",
      "GwenSceneParams",
      "NavigationRefusal",
      "NavigationResult",
      "SceneEnterInfo",
      "SceneExitInfo",
      "SceneGuard",
      "SceneGuardVerdict",
      "SceneOverlayKind",
      "SceneParamsArgs",
      "SceneParamsOf",
      "SceneReplaceArgs",
      "SceneStackEntry",
    ]) {
      expect(types, name).toContain(name);
    }
  });
});
