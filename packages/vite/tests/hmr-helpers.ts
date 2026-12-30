import type { Plugin, PluginOption } from "vite";
import { expect } from "vitest";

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

const HMR_ACCEPT_IMPORTS = [
  'import { ownActor as __gwenOwn, ranActorFile as __gwenRan } from "virtual:gwen/hmr";',
  'import { applyHotUpdate as __gwenHot } from "virtual:gwen/hmr";',
  'import { requestReload as __gwenReload } from "virtual:gwen/hmr";',
] as const;

export function withoutServeHmrAccept(code: string): string {
  let at = -1;
  for (const marker of HMR_ACCEPT_IMPORTS) {
    const found = code.indexOf(marker);
    if (found === -1) continue;
    at = found;
    break;
  }
  expect(at, "missing virtual:gwen/hmr accept import").toBeGreaterThanOrEqual(0);
  const from = at > 0 && code.charAt(at - 1) === "\n" ? at - 1 : at;
  return code
    .slice(0, from)
    .replaceAll("__gwenOwn(", "")
    .replace(/, __gwenRun, "[^"]*"\)/g, "");
}
