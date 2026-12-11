import type { ResolvedGwenConfig } from "./config";
import { isPlainRecord } from "./merge";

function copyFrozenValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  return copyFrozenNode(value, seen, true);
}

function copyFrozenNode(value: unknown, seen: WeakMap<object, unknown>, root: boolean): unknown {
  if (typeof value === "function" || value === null || typeof value !== "object") return value;
  const cached = seen.get(value);
  if (cached !== undefined) return cached;
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    for (const item of value) copy.push(copyFrozenNode(item, seen, false));
    return Object.freeze(copy);
  }
  if (!isPlainRecord(value)) return value;
  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  for (const key of Object.keys(value)) {
    if (key === "__proto__") continue;
    const child = value[key];
    copy[key] = root ? copyRootField(key, child, seen) : copyFrozenNode(child, seen, false);
  }
  if (root) copyOwnSymbols(value, copy);
  return Object.freeze(copy);
}

function copyRootField(key: string, child: unknown, seen: WeakMap<object, unknown>): unknown {
  if (key === "modules" && Array.isArray(child)) return Object.freeze(child.slice());
  if (key === "vite" || key === "hooks") return child;
  return copyFrozenNode(child, seen, false);
}

function copyOwnSymbols(source: object, target: object): void {
  for (const key of Object.getOwnPropertySymbols(source)) {
    const description = Object.getOwnPropertyDescriptor(source, key);
    if (description !== undefined) Object.defineProperty(target, key, description);
  }
}

export function freezeResolved(config: ResolvedGwenConfig): Readonly<ResolvedGwenConfig> {
  const frozen = copyFrozenValue(config, new WeakMap());
  if (!isPlainRecord(frozen)) return config;
  return frozen as Readonly<ResolvedGwenConfig>; // boundary: the deep copy has the shape of the config it copies
}
