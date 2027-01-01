/** `useRigidBody` and `useCollider` are gone from `@gwenjs/physics2d`; `usePhysics2D` stays. */

import { expect, it } from "vitest";

import * as api from "../src/index";
import mod from "../src/module";

const REMOVED = ["useRigidBody", "useCollider"];

it("the entry exports neither name", () => {
  const exported = Object.keys(api);
  expect(exported).toContain("usePhysics2D");
  expect(exported.filter((name) => REMOVED.includes(name))).toEqual([]);
});

it("the module auto-imports neither name", async () => {
  const imported: string[] = [];
  await mod.setup(
    {},
    {
      addPlugin() {},
      addAutoImports: (list) => void imported.push(...list.map(({ name }) => name)),
      addVitePlugin() {},
      addSourceTransform() {},
      extendViteConfig() {},
      hook() {},
      options: {},
    },
  );
  expect(imported).toContain("usePhysics2D");
  expect(imported.filter((name) => REMOVED.includes(name))).toEqual([]);
});
