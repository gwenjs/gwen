import type { FrameworkHookNamespace } from "@gwenjs/schema";

/**
 * Package that owns each framework hook namespace. One entry per name of
 * `GWEN_FRAMEWORK_HOOK_NAMESPACES`: a table that misses one name does not compile.
 * `physics` is the shared layer of `@gwenjs/physics-core`; `physics3d` stays its own key.
 * Internal: no package entry exports it.
 */
const FRAMEWORK_HOOK_OWNERS = {
  viewport: "@gwenjs/renderer-core",
  camera: "@gwenjs/camera-core",
  physics: "@gwenjs/physics-core",
  physics3d: "@gwenjs/physics3d",
} as const satisfies Record<FrameworkHookNamespace, string>;

/** Package that owns a framework namespace, or `undefined`. */
export function frameworkHookOwner(namespace: string): string | undefined {
  for (const [key, owner] of Object.entries(FRAMEWORK_HOOK_OWNERS)) {
    if (key === namespace) return owner;
  }
  return undefined;
}
