import { FRAMEWORK_HOOK_OWNERS } from "./framework-entries.generated.js";

/** Package that owns a framework namespace, or `undefined`. */
export function frameworkHookOwner(namespace: string): string | undefined {
  for (const [key, owner] of Object.entries(FRAMEWORK_HOOK_OWNERS)) {
    if (key === namespace) return owner;
  }
  return undefined;
}
