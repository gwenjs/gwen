/** `useJoint` and its types, through the public entry: the codes of the compiler. */
import { beforeAll, describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const head: [source: string][] = [
  ['import { useJoint } from "../../src/index.js";'],
  ['import type { UseJointHandle, UseJointOpts, JointHandle2D } from "../../src/index.js";'],
  ['import type { FixedJointOpts, RevoluteJointOpts } from "../../src/index.js";'],
  ['import type { PrismaticJointOpts, DistanceJointOpts } from "../../src/index.js";'],
  ['import type { SpringJointOpts } from "../../src/index.js";'],
  ['import type { EntityId } from "@gwenjs/schema";'],
  ["declare const ends: { bodyA: EntityId; bodyB: EntityId };"],
];

const snippets = {
  accepted: [
    ...head,
    ["const fixed: FixedJointOpts = { ...ends };"],
    ["const revolute: RevoluteJointOpts = { ...ends, limits: [0, 1] };"],
    ["const prismatic: PrismaticJointOpts = { ...ends, axis: { x: 1 } };"],
    ["const distance: DistanceJointOpts = { ...ends, maxLength: 1 };"],
    ["const spring: SpringJointOpts = { ...ends, restLength: 1, stiffness: 1, damping: 1 };"],
    ['const weld: UseJointOpts = { type: "fixed", ...fixed };'],
    ["const handle: UseJointHandle = useJoint(weld);"],
    ["const id: JointHandle2D = handle.id;"],
    ['useJoint({ type: "revolute", ...revolute });'],
    ['useJoint({ type: "prismatic", ...prismatic });'],
    ['useJoint({ type: "distance", ...distance });'],
    ['useJoint({ type: "spring", ...spring });'],
  ],
  // 2322: not of the union.
  refused: [...head, ['useJoint({ type: "ball", ...ends });', 2322]],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D joints through the entry", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;
  beforeAll(() => {
    compiled = compileSnippets(packageDirOf(import.meta.url, "../.."), "__joint-entry-", snippets);
  }, 60_000);

  it("ball is a type error", () => {
    expect([compiled?.reported.accepted, compiled?.reported.refused]).toEqual([
      compiled?.expected.accepted,
      compiled?.expected.refused,
    ]);
  });
});
