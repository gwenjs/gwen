import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const hmrFile = fileURLToPath(new URL("./browser/hmr.pw.ts", import.meta.url));

/** The 17 scenario titles. Two already live in `hmr.pw.ts`; the rest must be present too. */
const expected = [
  "editing a system keeps entity ids, runtime component values and the active scene without a page load",
  "editing an actor respawns only its instances with their props and keeps their ids",
  "editing the active scene keeps it active and the next transition uses the new onEnter",
  "editing a layout replaces only that layout's entities",
  "editing a local plugin tears it down before setup and keeps the world",
  "editing a source-linked package plugin swaps it in place",
  "the applied line lists closure state as reset",
  "a component layout change reloads and shows VITE:HMR_COMPONENT_LAYOUT_CHANGED",
  "an edit no module accepts reloads and shows VITE:HMR_NO_BOUNDARY",
  "adding a file under src/plugins reloads once and shows VITE:HMR_FILE_LIST_CHANGED",
  "adding a scene reloads once and shows VITE:HMR_SCENE_SET_CHANGED",
  "editing gwen.config.ts restarts the server, reloads the page once and shows VITE:HMR_CONFIG_CHANGED with the new config",
  "editing a src/modules file that the page also imports reloads the page once and shows VITE:HMR_MODULE_CHANGED",
  "a rebuilt WASM core reloads once and shows VITE:HMR_WASM_REBUILT, not VITE:HMR_NO_BOUNDARY",
  "an edit of a pre-bundled package plugin changes nothing and says nothing",
  "physics2d: a system edit is applied in place",
  "physics3d: a system edit is applied in place",
] as const;

/** Titles of `test("…"` calls. The string may sit on the line after `test(`. */
function titles(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/test\(\s*"([^"]+)"/g)) {
    const title = match[1];
    if (title !== undefined) found.push(title);
  }
  return found;
}

it("hmr.pw.ts holds every scenario of the ticket", () => {
  expect(existsSync(hmrFile)).toBe(true);
  const absent = expected.filter((title) => !titles(readFileSync(hmrFile, "utf8")).includes(title));
  expect(absent).toEqual([]);
});

const levelFile = fileURLToPath(new URL("./browser/dev-errors-level.pw.ts", import.meta.url));

/** A start that fails and is taken back: the message it leaves on the page. */
const levelScenarios = [
  "level factory throws",
  "level onEnter throws",
  "kept past a save",
  "closed for good",
  "second failure alone",
  "failed save with the kept text",
  "push on itself",
  "rollback fails",
  "return fails after a failed preload",
  "kept past a failed preload",
  "other name",
  "restart in place",
  "overlay",
] as const;

it("dev-errors-level.pw.ts holds every scenario", () => {
  expect(existsSync(levelFile)).toBe(true);
  const found = titles(readFileSync(levelFile, "utf8"));
  expect(levelScenarios.filter((title) => !found.includes(title))).toEqual([]);
});
