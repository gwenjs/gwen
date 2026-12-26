/** `contact.otherGroup` in 2D, proven by the TypeScript compiler on the physics2d sources. */
import { describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const declarations = [
  'import { defineCollisions, onAnyContact, onContact, type PhysicsGroup } from "../../src/index.js";',
  "const Groups = defineCollisions({ enemy: [] });",
  "declare const own: Parameters<Parameters<typeof onContact>[0]>[1];",
  "declare const any: Parameters<Parameters<typeof onAnyContact>[0]>[2];",
].map((source): [source: string, code?: number] => [source]);

const snippets = {
  accepted: [
    ...declarations,
    ["export const a: boolean = own.otherGroup === Groups.enemy;"],
    ["export const b: boolean = any.otherGroup === Groups.enemy;"],
    ["export const c: PhysicsGroup | undefined = own.otherGroup;"],
    ["export const d: PhysicsGroup | undefined = any.otherGroup;"],
  ],
  // 2540: a read-only property. 2322: a type that is not assignable.
  refused: [
    ...declarations,
    ["own.otherGroup = Groups.enemy;", 2540],
    ["any.otherGroup = Groups.enemy;", 2540],
    ["export const e: string | undefined = own.otherGroup;", 2322],
    ["export const f: string | undefined = any.otherGroup;", 2322],
    ["export const g: PhysicsGroup = own.otherGroup;", 2322],
  ],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D contact.otherGroup types, compiled against the physics2d sources", () => {
  it("other group types", () => {
    const { reported, expected } = compileSnippets(packageDir, "__other-group-", snippets);
    expect(reported).toEqual(expected);
  }, 60_000);
});
