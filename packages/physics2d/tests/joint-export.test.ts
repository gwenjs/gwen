/** `useJoint` leaves the 2D package, and the module auto-imports it. */

import { readFileSync } from "node:fs";
import type { GwenKit } from "@gwenjs/schema";
import { expect, it } from "vitest";

import * as api from "../src/index";
import mod from "../src/module";

const TYPES = [
  "UseJointOpts",
  "UseJointHandle",
  "JointHandle2D",
  "FixedJointOpts",
  "RevoluteJointOpts",
  "PrismaticJointOpts",
  "DistanceJointOpts",
  "SpringJointOpts",
];

it("exported and auto-imported", async () => {
  expect(Object.keys(api)).toContain("useJoint");

  const imports: Parameters<GwenKit["addAutoImports"]>[0] = [];
  await mod.setup(
    {},
    {
      addPlugin() {},
      addAutoImports: (list) => void imports.push(...list),
      addVitePlugin() {},
      addSourceTransform() {},
      extendViteConfig() {},
      hook() {},
      options: {},
    },
  );
  expect(imports).toContainEqual({ name: "useJoint", from: "@gwenjs/physics2d" });

  const snapshot = readFileSync(new URL("../public-api.snap.json", import.meta.url), "utf8");
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  for (const name of ["useJoint", ...TYPES]) {
    expect(snapshot).toContain(`"${name}"`);
    expect(readme).toContain(`\`${name}\``);
  }
});
