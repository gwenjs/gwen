// Read by `tsc` with only the generated virtual.d.ts: no `#gwen` path, no project config.
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export const core: Same<typeof import("#gwen/core"), typeof import("@gwenjs/core")> = true;
export const bridge: Same<typeof import("#gwen/bridge"), typeof import("@gwenjs/core/bridge")> =
  true;
export const system: Same<typeof import("#gwen/system"), typeof import("@gwenjs/core/system")> =
  true;
export const actor: Same<typeof import("#gwen/actor"), typeof import("@gwenjs/core/actor")> = true;
export const scene: Same<typeof import("#gwen/scene"), typeof import("@gwenjs/core/scene")> = true;
export const tween: Same<typeof import("#gwen/tween"), typeof import("@gwenjs/core/tween")> = true;
export const zone: Same<typeof import("#gwen/zone"), typeof import("@gwenjs/core/zone")> = true;
export const store: Same<typeof import("#gwen/store"), typeof import("@gwenjs/core/store")> = true;

// Control: two different targets are not the same type.
export const control: Same<typeof import("#gwen/core"), typeof import("@gwenjs/core/system")> =
  false;

// Names that are not engine entries.
export type Testing = typeof import("#gwen/testing");
export type Node = typeof import("#gwen/node");
export type Light = typeof import("#gwen/wasm/light");
export type SystemModule = typeof import("#gwen/system/module");
