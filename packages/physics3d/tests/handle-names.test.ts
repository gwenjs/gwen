/**
 * The physics3d entry exports the six unsuffixed handle names and none of the six suffixed ones.
 * A type has no runtime value, so the compiler lists what `src/index.ts` exports.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createPackageProgram, entryExports, packageDirOf } from "./support/ts-program";

const packageDir = packageDirOf(import.meta.url, "..");

const HANDLES = [
  "StaticBodyHandle",
  "DynamicBodyHandle",
  "KinematicBodyHandle",
  "BoxColliderHandle",
  "SphereColliderHandle",
  "CapsuleColliderHandle",
];

describe("physics3d handle names", () => {
  let names: string[] = [];

  beforeAll(() => {
    names = [...entryExports(createPackageProgram(packageDir), packageDir).keys()];
  }, 60_000);

  it("the suffixed 3D handle names are not public", () => {
    const actual = names.filter(
      (name) => HANDLES.includes(name) || HANDLES.includes(name.replace(/3D$/, "")),
    );
    expect(actual.sort()).toEqual([...HANDLES].sort());
  });
});
