/** `contact.otherGroup` in 2D, proven by the TypeScript compiler on the physics2d sources. */
import { describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const lines: [source: string, code?: number][] = [
  ['import { defineCollisions, onAnyContact, onContact, type PhysicsGroup } from "../../src";'],
  ["const Groups = defineCollisions({ enemy: [] });"],
  ["declare const own: Parameters<Parameters<typeof onContact>[0]>[1];"],
  ["declare const any: Parameters<Parameters<typeof onAnyContact>[0]>[2];"],
  // Before the writes: TypeScript narrows a property after one, even a refused one.
  ["export const g: PhysicsGroup = own.otherGroup;", 2322],
  // 2540: a read-only property. 2322: a type that is not assignable.
  ...["own", "any"].flatMap((c): [source: string, code?: number][] => [
    [`export const ${c}Same: boolean = ${c}.otherGroup === Groups.enemy;`],
    [`export const ${c}Held: PhysicsGroup | undefined = ${c}.otherGroup;`],
    [`export const ${c}Text: string | undefined = ${c}.otherGroup;`, 2322],
    [`${c}.otherGroup = Groups.enemy;`, 2540],
  ]),
];

describe("2D contact.otherGroup types, compiled against the physics2d sources", () => {
  it("other group types", () => {
    const { reported, expected } = compileSnippets(packageDir, "__other-group-", { lines });
    expect(reported).toEqual(expected);
  }, 60_000);
});
