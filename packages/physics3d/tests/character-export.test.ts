/** `useCharacterController` and its types leave the package, and the module auto-imports it. */

import { readFileSync } from "node:fs";
import type { GwenKit } from "@gwenjs/schema";
import { expect, it } from "vitest";

import * as api from "../src/index";
import mod from "../src/module";

it("is exported", () => {
  expect(Object.keys(api)).toContain("useCharacterController");

  const imports: Parameters<GwenKit["addAutoImports"]>[0] = [];
  mod.setup(
    {},
    {
      addPlugin() {},
      addAutoImports: (list) => void imports.push(...list),
      addVitePlugin() {},
      addSourceTransform() {},
      extendViteConfig() {},
      useFeature() {},
      hook() {},
      options: {},
    },
  );
  expect(imports).toContainEqual({ name: "useCharacterController", from: "@gwenjs/physics3d" });

  const snapshot = readFileSync(new URL("../public-api.snap.json", import.meta.url), "utf8");
  for (const name of [
    "useCharacterController",
    "CharacterControllerOpts",
    "UseCharacterControllerHandle",
  ]) {
    expect(snapshot).toContain(`"${name}"`);
  }
});
