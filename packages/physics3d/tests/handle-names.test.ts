/** The physics3d entry exports the six unsuffixed handle names and none of the six suffixed ones. */
import { beforeAll, describe, expect, it } from "vitest";
import { createPackageProgram, entryExports, packageDirOf } from "./support/ts-program";

const packageDir = packageDirOf(import.meta.url, "..");

const KINDS =
  "StaticBody DynamicBody KinematicBody BoxCollider SphereCollider CapsuleCollider".split(" ");
const HANDLES = KINDS.map((kind) => `${kind}Handle`);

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
