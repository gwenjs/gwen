/**
 * Each physics3d body and collider composable declares its unsuffixed handle as return type.
 * `expectTypeOf` cannot tell two structurally equal interfaces apart, and the box, sphere and
 * capsule handles are aliases of one interface: the compiler is asked for the return type
 * written on each composable.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  createPackageProgram,
  entryExports,
  packageDirOf,
  writtenReturnType,
} from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const composables: ReadonlyArray<readonly [composable: string, handle: string]> = [
  ["useStaticBody", "StaticBodyHandle"],
  ["useDynamicBody", "DynamicBodyHandle"],
  ["useKinematicBody", "KinematicBodyHandle"],
  ["useBoxCollider", "BoxColliderHandle"],
  ["useSphereCollider", "SphereColliderHandle"],
  ["useCapsuleCollider", "CapsuleColliderHandle"],
];

describe("physics3d composables, compiled against the physics3d sources", () => {
  let written: Array<readonly [string, string | undefined]> = [];

  // One program; building it type-loads the package sources.
  beforeAll(() => {
    const exported = entryExports(createPackageProgram(packageDir), packageDir);
    written = composables.map(([name]) => {
      const symbol = exported.get(name);
      return [name, symbol === undefined ? undefined : writtenReturnType(symbol)] as const;
    });
  }, 60_000);

  it("each 3D composable declares its unsuffixed handle", () => {
    expect(written).toEqual(composables);
  });
});
