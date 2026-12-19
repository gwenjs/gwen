/** Runs the generated entry and scenes module on real engines. Only their imports are bound; the wasm bridge and the visibility hold are inert. */

import { runInThisContext } from "node:vm";
import { expect } from "vitest";
import * as bootstrap from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "@gwenjs/core";
import type { SceneFactory } from "@gwenjs/core/scene";
import type { GwenSceneNavigator } from "@gwenjs/schema";
import { generateEntryModule, generateScenesModule } from "../src/entry-gen.js";
import { entryResolvedFixture } from "./entry-resolved-fixture.js";

/** The `import` and `export` lines of a generated module, as reads of the `__imports` table. */
function bound(source: string): string {
  return source
    .replace(/^import \* as (\w+) from ("[^"]+");$/gm, "const $1 = __imports[$2];")
    .replace(
      /^import \{ ([^}]+) \} from ("[^"]+");$/gm,
      (_line, names: string, from: string) =>
        `const { ${names.replaceAll(" as ", ": ")} } = __imports[${from}];`,
    )
    .replace(/^export (function|const) /gm, "$1 ");
}

const engines: GwenEngine[] = [];

/** Run the generated entry once: the engine it started (`loop: "external"`, the test advances it). */
export async function runEntry(scenes: readonly SceneFactory[], main: string): Promise<GwenEngine> {
  const imports: Record<string, unknown> = {
    "@gwenjs/core": {
      createEngine: async () => (engines[engines.length] = await createEngine({ maxEntities: 64 })),
    },
    "@gwenjs/core/bootstrap": {
      ...bootstrap,
      WasmBridgeImpl: class {
        async init() {}
      },
      holdWhenHidden: () => {},
    },
    "@gwenjs/core/wasm/light/factory": {},
    "virtual:gwen/local-plugins": { plugins: [] },
  };
  for (const { sceneName } of scenes)
    imports[`./scenes/${sceneName}`] = {
      [sceneName]: scenes.find((s) => s.sceneName === sceneName),
    };
  const infos = scenes.map(({ sceneName }) => ({
    file: "",
    className: sceneName,
    sceneName,
    isDefault: false,
    isFactory: true,
    isConst: true,
    relPath: `./scenes/${sceneName}`,
  }));
  const resolved = {
    ...entryResolvedFixture,
    engine: { variant: "light", loop: "external" },
  } as const;
  const body = bound(generateEntryModule(true, [], [], resolved))
    .replace(
      /^const \{ registerScenes, mainScene \} = .*$/m,
      bound(generateScenesModule(infos, main)),
    )
    .replace(/^bootstrap\(\)\.catch/m, "return bootstrap();");
  const run: unknown = runInThisContext(`(async (__imports, document) => {\n${body}\n})`);
  if (typeof run !== "function") throw new Error("the generated entry did not compile");
  await run(imports, {});
  const engine = engines.at(-1);
  if (engine === undefined) throw new Error("the entry made no engine");
  return engine;
}

/** Stop every engine the entries made, then rethrow the first failure. */
export async function stopEntries(): Promise<void> {
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
}

/** The `scenes` navigator of an engine the entry started. A missing one fails on an assertion. */
export function navigatorOf(engine: GwenEngine): GwenSceneNavigator {
  const navigator = engine.tryInject("scenes");
  expect(navigator).toBeDefined();
  if (navigator === undefined) throw new Error("no scenes navigator was provided");
  return navigator;
}
