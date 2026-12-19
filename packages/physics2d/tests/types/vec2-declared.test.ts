/**
 * The 2D public vectors are declared as `Vec2` of `@gwenjs/math`: the velocity of the dynamic and
 * kinematic handles, the velocity of a snapshot, and the `findPath` points. `expectTypeOf` takes
 * `{ x: number; y: number }` and `Vec2` for equal, so the compiler is asked which declaration
 * each type comes from.
 */
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";
import { createPackageProgram, entryExports, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const MATH_VEC2 = "Vec2 of @gwenjs/math";

/** Where a type is declared: `Vec2 of @gwenjs/math`, another named declaration, or its shape. */
function origin(type: ts.Type): string {
  const symbol = type.aliasSymbol ?? type.symbol;
  const file = symbol?.declarations?.[0]?.getSourceFile().fileName ?? "";
  if (symbol?.getName() === "Vec2" && /\/math\/(src|dist)\/types\.(d\.)?ts$/.test(file)) {
    return MATH_VEC2;
  }
  return symbol === undefined
    ? "no declaration"
    : `${symbol.getName()} in ${file.split("/").slice(-3).join("/")}`;
}

describe("physics2d public vectors, compiled against the physics2d sources", () => {
  let found: Record<string, string> = {};

  // One program; building it type-loads the package sources.
  beforeAll(() => {
    const program = createPackageProgram(packageDir);
    const checker = program.getTypeChecker();
    const exported = entryExports(program, packageDir);
    // `PhysicsEntitySnapshot` is the return type of `getBodySnapshot`, not an entry export.
    const tilemap = program.getSourceFile(`${packageDir}/src/types/tilemap.ts`);
    const tilemapSymbol = tilemap && checker.getSymbolAtLocation(tilemap);
    const member = (owner: string, name: string): ts.Type => {
      const symbol =
        owner === "PhysicsEntitySnapshot"
          ? tilemapSymbol?.exports?.get(ts.escapeLeadingUnderscores(owner))
          : exported.get(owner);
      const property = symbol && checker.getDeclaredTypeOfSymbol(symbol).getProperty(name);
      if (property === undefined) throw new Error(`${owner}.${name} is not declared`);
      return checker.getTypeOfSymbol(property);
    };
    const findPath = member("Physics2DAPI", "findPath").getCallSignatures()[0];
    if (findPath === undefined) throw new Error("findPath has no call signature");
    const [from, to] = findPath.getParameters();
    if (from === undefined || to === undefined) throw new Error("findPath misses a point");
    found = {
      "DynamicBodyHandle.velocity": origin(member("DynamicBodyHandle", "velocity")),
      "KinematicBodyHandle.velocity": origin(member("KinematicBodyHandle", "velocity")),
      "PhysicsEntitySnapshot.velocity": origin(
        checker.getNonNullableType(member("PhysicsEntitySnapshot", "velocity")),
      ),
      "findPath from": origin(checker.getTypeOfSymbol(from)),
      "findPath to": origin(checker.getTypeOfSymbol(to)),
      "findPath result": origin(
        checker.getReturnTypeOfSignature(findPath).getNumberIndexType() ?? checker.getAnyType(),
      ),
    };
  }, 60_000);

  it("2D public vectors are declared as Vec2", () => {
    expect(found).toEqual({
      "DynamicBodyHandle.velocity": MATH_VEC2,
      "KinematicBodyHandle.velocity": MATH_VEC2,
      "PhysicsEntitySnapshot.velocity": MATH_VEC2,
      "findPath from": MATH_VEC2,
      "findPath to": MATH_VEC2,
      "findPath result": MATH_VEC2,
    });
  });
});
