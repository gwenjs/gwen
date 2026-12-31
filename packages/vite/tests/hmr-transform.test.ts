/** `gwen:hmr-accept`: accept code on a module whose value exports are all recognised definitions. */
import { describe, expect, it } from "vitest";
import type { Plugin, PluginOption } from "vite";
import { resolveConfig } from "./isolated-server.js";
import { flatPlugins } from "./hmr-helpers.js";
import { gwen } from "../src/index.js";
import { gwenVitePlugin } from "../src/plugins/index.js";
import { actorName } from "../src/transforms/actor-name.js";
import { hmrAccept } from "../src/transforms/hmr-accept.js";
import { runPipeline } from "./transform-pipeline/helpers.js";

const SYSTEM = `import { defineSystem } from "@gwenjs/core/system";\nexport const Move = defineSystem(() => {});\n`;

async function inject(code: string, id = "/src/systems/move.ts"): Promise<string> {
  const out = await runPipeline(code, { units: [hmrAccept()], id });
  return out?.code ?? code;
}

describe("gwen:hmr-accept", () => {
  it.each([
    ["system", "@gwenjs/core/system", "defineSystem"],
    ["actor", "@gwenjs/core/actor", "defineActor"],
    ["scene", "@gwenjs/core/scene", "defineScene"],
    ["layout", "@gwenjs/core/actor", "defineLayout"],
    ["component", "@gwenjs/core", "defineComponent"],
  ])("accept code is injected for a %s module", async (kind, source, callee) => {
    const out = await inject(
      `import { ${callee} } from "${source}";\nexport const Thing = ${callee}("Thing", () => {});\n`,
    );
    expect(out).toContain('from "virtual:gwen/hmr"');
    expect(out).toContain("import.meta.hot.accept(");
    expect(out).toContain(`Thing: ["${kind}", Thing]`);
  });

  it("no injection when one value export is unrecognised, injection when all are recognised", async () => {
    const mixed = `${SYSTEM}export const limit = 3;\n`;
    expect(await inject(SYSTEM)).toContain("import.meta.hot.accept(");
    expect(await inject(mixed)).not.toContain("import.meta.hot");
  });

  it("type-only exports are ignored", async () => {
    const out = await inject(
      `${SYSTEM}export type Mode = "a" | "b";\nexport interface Opts { n: number }\n`,
    );
    expect(out).toContain("import.meta.hot.accept(");
  });

  it("a module with no value export gets nothing, a default export of a definition is recognised", async () => {
    expect(await inject(`export type Mode = "a";\n`)).not.toContain("import.meta.hot");
    const out = await inject(
      `import { defineSystem } from "@gwenjs/core/system";\nexport default defineSystem("Move", () => {});\n`,
    );
    expect(out).toContain("let __gwenDefault;");
    expect(out).toContain('export default (__gwenDefault = defineSystem("Move", () => {}));');
    expect(out).toContain('default: ["system", __gwenDefault]');
    const root = "/Users/me/game";
    const routed = await runPipeline(
      `import { defineScene } from "@gwenjs/core/scene";\nexport const Menu = defineScene("menu", () => {});\n`,
      { units: [hmrAccept({ root })], id: `${root}/src/router.ts` },
    );
    expect(routed?.code ?? "").toContain(
      '__gwenHot(import.meta.hot, __gwenPrev, next, "src/router.ts")',
    );
  });

  it("a default export of a local scene is accepted once", async () => {
    const head = `import { defineScene } from "@gwenjs/core/scene";\n`;
    const call = `Level = defineScene("level", () => {});\nexport default Level;\n`;
    const local = await inject(`${head}const ${call}`);
    expect(local).toContain('const __gwenPrev = { default: ["scene", Level] };');
    const both = await inject(`${head}export const ${call}`);
    expect(both).toContain('const __gwenPrev = { Level: ["scene", Level] };');
  });

  it("a re-export from another module is unrecognised", async () => {
    expect(await inject(SYSTEM)).toContain("import.meta.hot.accept(");
    const out = await inject(`${SYSTEM}export { Other } from "./other";\n`);
    expect(out).not.toContain("import.meta.hot");
  });

  it("a defineSystem under an alias is recognised, a local function with that name is not", async () => {
    const aliased = await inject(
      `import { defineSystem as ds } from "@gwenjs/core/system";\nexport const Move = ds(() => {});\n`,
    );
    expect(aliased).toContain('Move: ["system", Move]');
    const local = await inject(`function defineSystem() {}\nexport const Move = defineSystem();\n`);
    expect(local).not.toContain("import.meta.hot");
  });

  it("a module that calls the removed router gets no boundary", async () => {
    const out = await inject(
      `import { defineSceneRouter } from "@gwenjs/core/scene";\nexport const AppRouter = defineSceneRouter({});\n`,
      "/src/router.ts",
    );
    expect(out).not.toContain("import.meta.hot");
  });

  it("reports the names of wrapped actors", async () => {
    const out = await inject(
      [
        'import { defineActor, definePrefab } from "@gwenjs/core/actor";',
        'import { NAME } from "./names";',
        "const prefab = definePrefab([]);",
        "export const Hero = defineActor(prefab, () => 0) satisfies object;",
        "export const Foe = defineActor(prefab, () => 0) as object;",
        "export function make() {",
        "  const Inner = defineActor(prefab, () => 0) satisfies object;",
        "  return Inner;",
        "}",
        "export const Named = defineActor(NAME, prefab, () => 0) satisfies object;",
        "",
      ].join("\n"),
      "/src/actors/a.ts",
    );
    expect(out).toContain('"src/actors/a.ts", ["Hero","Foe"]);');
  });

  it("reports default export names", async () => {
    const root = "/Users/me/game";
    const out = await runPipeline(
      [
        'import { defineActor, definePrefab } from "@gwenjs/core/actor";',
        "const prefab = definePrefab([]);",
        "export default defineActor(prefab, () => 0) satisfies object;",
        "",
      ].join("\n"),
      // `hmrAccept` gets no root of its own here: the name reads the root of the pipeline.
      { units: [actorName, hmrAccept()], id: `${root}/src/actors/a.ts`, root },
    );
    const code = out?.code ?? "";
    const written = /defineActor\("(a-[a-z][0-9a-z]{3})"/.exec(code)?.[1];
    expect(written).toBeDefined();
    expect(code).toContain(`["${written}"]);`);
  });

  it("the unit skips the ids its owner excludes", async () => {
    const skipped = await runPipeline(SYSTEM, {
      units: [hmrAccept({ skip: (id) => id.includes("/src/plugins/") })],
      id: "/src/plugins/p.ts",
    });
    const kept = await runPipeline(SYSTEM, {
      units: [hmrAccept({ skip: (id) => id.includes("/src/plugins/") })],
      id: "/src/systems/p.ts",
    });
    expect(kept?.code ?? "").toContain("import.meta.hot.accept(");
    expect(skipped).toBeNull();
  });
});

async function transformAs(list: Plugin[], command: "serve" | "build", code: string, id: string) {
  const config = await resolveConfig({ configFile: false, logLevel: "silent" }, command);
  for (const plugin of list) {
    const hook = plugin.configResolved;
    if (typeof hook === "function") await hook.call({} as never, config);
  }
  const pipeline = list.find((plugin) => plugin.name === "gwen:transform-pipeline");
  const start = pipeline?.buildStart;
  if (typeof start === "function") await start.call({} as never, {} as never);
  const transform = pipeline?.transform;
  if (typeof transform !== "function") throw new Error("pipeline has no transform");
  const host = {
    error: (e: unknown) => {
      throw e;
    },
    resolve: async () => null,
    warn() {},
  };
  const out: unknown = await transform.call(host as never, code, id, {
    moduleType: "ts",
    rawId: id,
    attributes: {},
    phase: "evaluation",
  });
  return typeof out === "object" && out !== null && "code" in out ? String(out.code) : code;
}

describe("gwen:hmr-accept registration", () => {
  it.each([
    ["gwen()", () => gwen()],
    ["gwenVitePlugin()", () => gwenVitePlugin()],
  ] satisfies Array<[string, () => PluginOption]>)(
    "%s injects on serve and not on build for the same module",
    async (_name, make) => {
      const served = await transformAs(
        flatPlugins(make()),
        "serve",
        SYSTEM,
        "/src/systems/move.ts",
      );
      const built = await transformAs(flatPlugins(make()), "build", SYSTEM, "/src/systems/move.ts");
      expect(served).toContain("import.meta.hot.accept(");
      expect(built).not.toContain("import.meta.hot");
    },
  );

  it("folder hmr flags skip that folder only, and a system path is root-relative", async () => {
    const root = (await resolveConfig({ configFile: false, logLevel: "silent" }, "serve")).root;
    const rows = [
      [{ actors: { hmr: false } }, {}, "src/actors/a.ts"],
      [{ localPlugins: { hmr: false } }, {}, "src/plugins/a.ts"],
      [{ localModules: { hmr: false } }, {}, "src/modules/a.ts"],
      [{ localPlugins: { hmr: false } }, { localPlugins: false }, "src/plugins/a.ts"],
    ] as const;
    for (const [off, on, rel] of rows) {
      const skipped = await transformAs(
        flatPlugins(gwenVitePlugin(off)),
        "serve",
        SYSTEM,
        `${root}/${rel}`,
      );
      const accepted = await transformAs(
        flatPlugins(gwenVitePlugin(on)),
        "serve",
        SYSTEM,
        `${root}/${rel}`,
      );
      const kept = await transformAs(
        flatPlugins(gwenVitePlugin(off)),
        "serve",
        SYSTEM,
        `${root}/src/systems/move.ts`,
      );
      expect(skipped, rel).not.toContain("import.meta.hot");
      expect(accepted, rel).toContain("import.meta.hot.accept(");
      expect(kept, rel).toContain('"src/systems/move.ts"');
    }
  });
});
