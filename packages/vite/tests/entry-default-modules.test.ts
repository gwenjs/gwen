import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import * as path from "node:path";
import type { ConfigEnv, UserConfig } from "vite";
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import { gwen } from "../src/index";
import { generateEntryModule } from "../src/entry-gen.js";
import { entryResolvedFixture } from "./entry-resolved-fixture.js";

type ConfigHook = (config: UserConfig, env: ConfigEnv) => Promise<UserConfig | null | void>;
type ResolveHook = (this: unknown, id: string, importer: string | undefined) => unknown;

const roots: string[] = [];

function emptyProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gwen-vite-default-modules-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, "gwen.config.ts"), "export default { modules: [] };\n");
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

/** Local name of `exported` imported from `source`, read from the import lines of the entry. */
function localNameOf(code: string, exported: string, source: string): string | undefined {
  const line = new RegExp(`^import \\{ ${exported} as (\\w+) \\} from "${source}";$`, "m");
  return line.exec(code)?.[1];
}

/** What `resolveId` gives for `id` imported by the entry of an empty project, from `@gwenjs/app`. */
async function resolvedFromEntry(id: string): Promise<unknown> {
  const root = emptyProject();
  const plugin = gwen()[0];
  if (!plugin) throw new Error("gwen() returned no plugin");
  const config = plugin.config;
  const resolveId = plugin.resolveId;
  if (typeof config !== "function" || typeof resolveId !== "function") {
    throw new Error("the plugin has no config or resolveId hook");
  }
  await (config as ConfigHook)({ root }, { command: "serve", mode: "development" });
  const asked: unknown[][] = [];
  const context = {
    resolve: async (...args: unknown[]) => {
      asked.push(args);
      return { id: "resolved-from-app" };
    },
  };
  const entry = "\0/@gwenjs/gwen-entry";
  const result = await (resolveId as ResolveHook).call(context, id, entry);
  if (result !== null) {
    expect(asked.map((args) => args.slice(0, 2))).toEqual([
      [id, createRequire(import.meta.url).resolve("@gwenjs/app/package.json")],
    ]);
  }
  return result;
}

describe("the entry built from the default modules", () => {
  it("the entry installs both renderer plugins before config plugins", async () => {
    const root = emptyProject();
    const app = new GwenApp();
    const config = await resolveGwenConfig(root);
    await app.setupModules(config, { root });
    const code = generateEntryModule(
      false,
      app.pluginDeclarations,
      [],
      { ...entryResolvedFixture, plugins: [{ src: "@scope/cfg" }] },
      "release",
      app.bootstrapDeclarations,
    );
    const viewports = localNameOf(code, "RenderHostPlugin", "@gwenjs/renderer-core");
    const screen = localNameOf(code, "ScreenPlugin", "@gwenjs/renderer-core");
    expect(viewports).toBeDefined();
    expect(screen).toBeDefined();
    expect(code).not.toContain('from "@gwenjs/app"');
    const viewportsAt = code.indexOf(
      `await engine.use(${viewports}({ ["viewports"]: __gwenConfig["viewports"] }));`,
    );
    const screenAt = code.indexOf(`await engine.use(${screen}());`);
    const configAt = code.indexOf("await engine.use(_gwenCfg0(");
    expect(viewportsAt).toBeGreaterThanOrEqual(0);
    expect(screenAt).toBeGreaterThan(viewportsAt);
    expect(configAt).toBeGreaterThan(screenAt);
  });

  it("resolveId sends the entry's renderer-core import through the app", async () => {
    expect(await resolvedFromEntry("@gwenjs/renderer-core")).toEqual({ id: "resolved-from-app" });
  });

  it("debug entry resolves through the app", async () => {
    const id = "@gwenjs/renderer-core/debug";
    expect(await resolvedFromEntry(id)).toEqual({ id: "resolved-from-app" });
  });
});
