/** Each 3D composable declares its unsuffixed handle as written return type (the box, sphere and capsule handles are aliases of one interface). */
import { beforeAll, describe, expect, it } from "vitest";
import {
  createPackageProgram,
  entryExports,
  packageDirOf,
  writtenReturnType,
} from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");
const handles = ["Static", "Dynamic", "Kinematic"].map((kind) => [
  `use${kind}Body`,
  `${kind}BodyHandle`,
]);
for (const kind of ["Box", "Sphere", "Capsule"]) {
  handles.push([`use${kind}Collider`, `${kind}ColliderHandle`]);
}

describe("physics3d composables, compiled against the physics3d sources", () => {
  let written: Array<string | undefined> = [];

  beforeAll(() => {
    const exported = entryExports(createPackageProgram(packageDir), packageDir);
    written = handles.map(([name]) => writtenReturnType(exported.get(name ?? "")));
  }, 60_000);

  it("each 3D composable declares its unsuffixed handle", () => {
    expect(written).toEqual(handles.map(([, handle]) => handle));
  });
});
