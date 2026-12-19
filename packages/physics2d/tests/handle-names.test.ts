/**
 * The physics2d entry exports `SphereColliderHandle` and no `CircleColliderHandle`. A type has
 * no runtime value, so the compiler lists what `src/index.ts` exports.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createPackageProgram, entryExports, packageDirOf } from "./support/ts-program";

const packageDir = packageDirOf(import.meta.url, "..");

describe("physics2d handle names", () => {
  let names: string[] = [];

  beforeAll(() => {
    names = [...entryExports(createPackageProgram(packageDir), packageDir).keys()];
  }, 60_000);

  it("CircleColliderHandle is replaced by SphereColliderHandle", () => {
    const actual = names.filter((name) => /^(Circle|Sphere)ColliderHandle$/.test(name));
    expect(actual).toEqual(["SphereColliderHandle"]);
  });
});
