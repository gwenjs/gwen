/** `useSphereCollider` declares `SphereColliderHandle` as written return type (the 2D handles are structurally equal). */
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
