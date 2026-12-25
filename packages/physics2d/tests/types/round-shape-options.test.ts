/**
 * The 2D options of the box, sphere and capsule colliders and of the dynamic body, the two round
 * handles, and the service and 3D options they leave alone, proven by the TypeScript compiler: each
 * snippet is compiled against the physics2d sources, and each test asserts its diagnostic codes.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const all =
  "offsetX: 1, offsetY: 1, sensor: true, friction: 1, restitution: 1, oneWay: true, layer: 1, mask: 1";
/** The names every 3D collider option bag has. */
const shared =
  '"layer" | "mask" | "sensor" | "oneWay" | "material" | "offsetX" | "offsetY" | "offsetZ" | "friction" | "restitution" | "group"';
const names = 'import { useCapsuleCollider, useSphereCollider } from "../../src/index.js";';
const boxNames =
  'import { useBoxCollider, useDynamicBody, usePhysics2D } from "../../src/index.js";';

const snippets = {
  accepted: [
    [names],
    ['import type { CapsuleColliderHandle, SphereColliderHandle } from "../../src/index.js";'],
    [
      'import type { BodyCollider, BoxColliderOptions, CapsuleColliderOptions, SphereColliderOptions } from "@gwenjs/physics-core";',
    ],
    [`const sphere: SphereColliderHandle = useSphereCollider({ radius: 1, ${all} });`],
    [
      `const capsule: CapsuleColliderHandle = useCapsuleCollider({ radius: 1, height: 2, ${all} });`,
    ],
    ["type Handle = BodyCollider & { readonly colliderId: number };"],
    ["export const handles: Handle[] = [sphere, capsule];"],
    ["export const flags: boolean[] = [sphere.isSensor, capsule.isSensor];"],
    ["type Same<A, B> = [A, B] extends [B, A] ? true : false;"],
    [`type Shared = ${shared};`],
    ['export const box: Same<keyof BoxColliderOptions<"3d">, Shared | "w" | "h" | "d"> = true;'],
    ['export const ball: Same<keyof SphereColliderOptions<"3d">, Shared | "radius"> = true;'],
    [
      'export const rod: Same<keyof CapsuleColliderOptions<"3d">, Shared | "radius" | "height" | "axis"> = true;',
    ],
  ],
  // 2353: an object literal has a property the type does not. 2561: the same, with a near name.
  refused: [
    [names],
    ["useSphereCollider({ radius: 1, isSensor: true });", 2561],
    ['useSphereCollider({ radius: 1, material: "ice" });', 2353],
    ["useCapsuleCollider({ radius: 1, height: 2, isSensor: true });", 2561],
    ['useCapsuleCollider({ radius: 1, height: 2, material: "ice" });', 2353],
  ],
  boxAccepted: [
    [boxNames],
    ['import type { DynamicBodyOptions } from "@gwenjs/physics-core";'],
    [`useBoxCollider({ w: 1, h: 1, ${all} });`],
    ['declare const id: Parameters<ReturnType<typeof usePhysics2D>["addBoxCollider"]>[0];'],
    ["usePhysics2D().addBoxCollider(id, 1, 1, { isSensor: true });"],
    ['export const kept: "isSensor" extends keyof DynamicBodyOptions<"3d"> ? true : false = true;'],
  ],
  boxRefused: [
    [boxNames],
    ["useBoxCollider({ w: 1, h: 1, isSensor: true });", 2561],
    ['useBoxCollider({ w: 1, h: 1, material: "ice" });', 2353],
    ['useDynamicBody({ shape: "box" });', 2353],
  ],
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D round shape options, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;

  // One program for every snippet; building it type-loads the package sources.
  beforeAll(() => {
    compiled = compileSnippets(packageDir, "__round-shape-", snippets);
  }, 60_000);

  /** What the snippets `keys` report, and what they must report. */
  const of = (...keys: (keyof typeof snippets)[]) => ({
    reported: keys.map((key) => compiled?.reported[key]),
    expected: keys.map((key) => compiled?.expected[key]),
  });

  it("2D options", () => {
    const { reported, expected } = of("accepted", "refused");
    expect(reported).toEqual(expected);
  });

  it("box options", () => {
    const { reported, expected } = of("boxAccepted", "boxRefused");
    expect(reported).toEqual(expected);
  });
});
