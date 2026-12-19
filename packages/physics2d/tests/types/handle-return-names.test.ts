/**
 * The physics2d `useSphereCollider` declares `SphereColliderHandle` as return type. The box,
 * sphere and capsule handles are structurally equal, so `expectTypeOf` cannot tell them apart:
 * the compiler is asked for the return type written on the composable.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  createPackageProgram,
  entryExports,
  packageDirOf,
  writtenReturnType,
} from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

describe("physics2d composables, compiled against the physics2d sources", () => {
  let written: string | undefined;

  // One program; building it type-loads the package sources.
  beforeAll(() => {
    const symbol = entryExports(createPackageProgram(packageDir), packageDir).get(
      "useSphereCollider",
    );
    written = symbol === undefined ? undefined : writtenReturnType(symbol);
  }, 60_000);

  it("useSphereCollider declares SphereColliderHandle", () => {
    expect(written).toBe("SphereColliderHandle");
  });
});
