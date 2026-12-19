/**
 * The 2D public vectors are declared as `Vec2` of `@gwenjs/math`. `expectTypeOf` takes
 * `{ x: number; y: number }` and `Vec2` for equal, so the compiler says where each type is declared.
 */
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";
import { createPackageProgram, entryExports, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");
const MATH_VEC2 = "Vec2 of @gwenjs/math";

/** `Vec2 of @gwenjs/math`, or the name and file of the declaration, or `__type` for a literal. */
function origin(type: ts.Type): string {
  const symbol = type.aliasSymbol ?? type.symbol;
  const file = symbol?.declarations?.[0]?.getSourceFile().fileName ?? "";
  if (symbol?.getName() === "Vec2" && /\/math\/(src|dist)\/types\.(d\.)?ts$/.test(file)) {
    return MATH_VEC2;
  }
  return `${symbol?.getName()} in ${file.split("/").slice(-3).join("/")}`;
}

describe("physics2d public vectors, compiled against the physics2d sources", () => {
  let found: Record<string, string> = {};

  beforeAll(() => {
    const program = createPackageProgram(packageDir);
    const checker = program.getTypeChecker();
    const exported = entryExports(program, packageDir);
    // `PhysicsEntitySnapshot` is the return type of `getBodySnapshot`, not an entry export.
    const tilemap = program.getSourceFile(`${packageDir}/src/types/tilemap.ts`);
    const snapshot =
      tilemap &&
      checker
        .getSymbolAtLocation(tilemap)
        ?.exports?.get(ts.escapeLeadingUnderscores("PhysicsEntitySnapshot"));
    const member = (owner: ts.Symbol | undefined, name: string): ts.Type => {
      const property = owner && checker.getDeclaredTypeOfSymbol(owner).getProperty(name);
      if (property === undefined) throw new Error(`${name} is not declared`);
      return checker.getTypeOfSymbol(property);
    };
    const findPath = member(exported.get("Physics2DAPI"), "findPath").getCallSignatures()[0];
    const [from, to] = findPath?.getParameters() ?? [];
    if (findPath === undefined || from === undefined || to === undefined)
      throw new Error("findPath");
    found = {
      "DynamicBodyHandle.velocity": origin(member(exported.get("DynamicBodyHandle"), "velocity")),
      "KinematicBodyHandle.velocity": origin(
        member(exported.get("KinematicBodyHandle"), "velocity"),
      ),
      "PhysicsEntitySnapshot.velocity": origin(
        checker.getNonNullableType(member(snapshot, "velocity")),
      ),
      "findPath from": origin(checker.getTypeOfSymbol(from)),
      "findPath to": origin(checker.getTypeOfSymbol(to)),
      "findPath result": origin(
        checker.getReturnTypeOfSignature(findPath).getNumberIndexType() ?? checker.getAnyType(),
      ),
    };
  }, 60_000);

  it("2D public vectors are declared as Vec2", () => {
    expect(Object.entries(found).filter(([, where]) => where !== MATH_VEC2)).toEqual([]);
  });
});
