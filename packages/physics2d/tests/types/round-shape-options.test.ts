/**
 * The 2D options and the handle of `useSphereCollider` and `useCapsuleCollider`, and the 3D
 * collider options they leave alone, proven by the TypeScript compiler: each snippet is compiled
 * against the physics2d sources, and the test asserts the diagnostic code on each line.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { compileSnippets, packageDirOf } from "../support/ts-program";

const packageDir = packageDirOf(import.meta.url, "../..");

const all =
  "offsetX: 1, offsetY: 1, sensor: true, friction: 1, restitution: 1, oneWay: true, layer: 1, mask: 1";
/** The names every 3D collider option bag has. */
const shared =
  '"layer" | "mask" | "isSensor" | "material" | "offsetX" | "offsetY" | "offsetZ" | "friction" | "restitution"';
const names = 'import { useCapsuleCollider, useSphereCollider } from "../../src/index.js";';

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
} satisfies Record<string, [source: string, code?: number][]>;

describe("2D round shape options, compiled against the physics2d sources", () => {
  let compiled: ReturnType<typeof compileSnippets> | undefined;

  // One program for every snippet; building it type-loads the package sources.
  beforeAll(() => {
    compiled = compileSnippets(packageDir, "__round-shape-", snippets);
  }, 60_000);

  it("2D options", () => {
    expect(compiled?.reported).toEqual(compiled?.expected);
  });
});
