/** The options of the 2D `useJoint`: the diagnostic codes of the compiler, on the sources. */
import { beforeAll, describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const head: [source: string][] = [
  ['import { useJoint } from "../../src/composables/use-joint.js";'],
  ['import type { EntityId } from "@gwenjs/schema";'],
  ["declare const ends: { bodyA: EntityId; bodyB: EntityId };"],
];
const spring = "restLength: 1, stiffness: 1, damping: 1";

const snippets = {
  accepted: [
    ...head,
    ['useJoint({ type: "fixed", ...ends, anchorA: { x: 1 }, anchorB: { y: 1 } });'],
    ['useJoint({ type: "revolute", ...ends, limits: [0, 1] });'],
    ['useJoint({ type: "prismatic", ...ends, axis: { x: 1 }, limits: [0, 1] });'],
    ['useJoint({ type: "distance", ...ends, maxLength: 1 });'],
    [`useJoint({ type: "spring", ...ends, ${spring} });`],
  ],
  // 2322: not of the union. 2353: an unknown property. 2345: a required one is missing.
  refused: [
    ...head,
    ['useJoint({ type: "ball", ...ends });', 2322],
    ['useJoint({ type: "fixed", ...ends, limits: [0, 1] });', 2353],
    ['useJoint({ type: "revolute", ...ends, axis: { x: 1 } });', 2353],
    ['useJoint({ type: "prismatic", ...ends, maxLength: 1 });', 2353],
    ['useJoint({ type: "distance", ...ends, maxLength: 1, restLength: 1 });', 2353],
    [`useJoint({ type: "spring", ...ends, ${spring}, maxLength: 1 });`, 2353],
    ['useJoint({ type: "distance", ...ends });', 2345],
  ],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D joint options, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;
  beforeAll(() => {
    compiled = compileSnippets(packageDir, "__joint-", snippets);
  }, 60_000);

  it("wrong kind or option", () => {
    expect([compiled?.reported.accepted, compiled?.reported.refused]).toEqual([
      compiled?.expected.accepted,
      compiled?.expected.refused,
    ]);
  });
});
