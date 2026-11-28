import type { Plugin, PluginOption } from "vite";

/** Every Vite plugin of a (possibly nested) `PluginOption`, in order. */
export function flatPlugins(option: PluginOption): Plugin[] {
  const found: Plugin[] = [];
  const visit = (item: PluginOption): void => {
    if (Array.isArray(item)) {
      for (const inner of item) visit(inner);
      return;
    }
    if (typeof item === "object" && item !== null && "name" in item) found.push(item);
  };
  visit(option);
  return found;
}
