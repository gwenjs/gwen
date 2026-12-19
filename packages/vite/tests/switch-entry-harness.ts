/**
 * Runs the generated entry of a project with scenes on real engines.
 * The entry text and the scenes module text are the ones the plugin generates. Only their imports are
 * bound: the engine factory loads the node wasm, the glue bridge and the visibility hold are
 * inert, and the scene files are the factories the test hands over.
 */

import { runInThisContext } from "node:vm";
import * as bootstrap from "@gwenjs/core/bootstrap";
import { createEngine as createNodeEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "@gwenjs/core";
import type { GwenSceneNavigator } from "@gwenjs/schema";
import type { SceneFactory } from "@gwenjs/core/scene";
import { generateEntryModule, generateScenesModule } from "../src/entry-gen.js";
import type { SceneInfo } from "../src/scanners/index.js";
import { entryResolvedFixture } from "./entry-resolved-fixture.js";

type Bindings = Record<string, unknown>;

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

async function evaluate(body: string, imports: Bindings, document: object): Promise<unknown> {
  const run: unknown = runInThisContext(`(async (__imports, document, console) => {\n${body}\n})`);
  if (typeof run !== "function") throw new Error("the generated module did not compile");
  const result: unknown = await run(imports, document, { error() {} });
  return result;
}

function isScenesModule(value: unknown): value is {
  registerScenes: (registry: unknown) => void;
  mainScene: string | undefined;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "registerScenes" in value &&
    typeof value.registerScenes === "function" &&
    "mainScene" in value
  );
}

/** The `scenes` module of a project whose `src/scenes` holds `scenes`, main scene `main`. */
async function scenesModule(scenes: readonly SceneFactory[], main: string) {
  const infos: SceneInfo[] = scenes.map((scene) => ({
    file: `/project/src/scenes/${scene.sceneName}.ts`,
    className: scene.sceneName,
    sceneName: scene.sceneName,
    isDefault: false,
    isFactory: true,
    isConst: true,
    relPath: `./scenes/${scene.sceneName}`,
  }));
  const imports: Bindings = {};
  for (const scene of scenes) imports[`./scenes/${scene.sceneName}`] = { [scene.sceneName]: scene };
  const code = `${bound(generateScenesModule(infos, main))}\nreturn { registerScenes, mainScene };`;
  const loaded = await evaluate(code, imports, {});
  if (!isScenesModule(loaded)) throw new Error("the scenes module has no registerScenes");
  return loaded;
}

/** Engines the entries made, stopped by `stopEntries`. */
const engines: GwenEngine[] = [];

/**
 * Run the generated entry once. Resolves with the engine it started (a `loop: "external"` one: the
 * test advances it) and rejects with the fatal text when the entry failed.
 */
export async function runEntry(scenes: readonly SceneFactory[], main: string): Promise<GwenEngine> {
  const fatal: string[] = [];
  const document = {
    createElement: () => ({ style: { cssText: "" }, textContent: "" }),
    body: {
      textContent: "",
      appendChild(element: { textContent: string }) {
        fatal.push(element.textContent);
      },
    },
  };
  const made: GwenEngine[] = [];
  const imports: Bindings = {
    "@gwenjs/core": {
      createEngine: async () => {
        const engine = await createNodeEngine({ maxEntities: 64 });
        made.push(engine);
        engines.push(engine);
        return engine;
      },
    },
    "@gwenjs/core/bootstrap": {
      ...bootstrap,
      WasmBridgeImpl: class {
        async init(): Promise<void> {}
      },
      holdWhenHidden: () => {},
    },
    "@gwenjs/core/wasm/light/factory": {},
    "virtual:gwen/local-plugins": { plugins: [] },
    "/@gwenjs/gwen-scenes": await scenesModule(scenes, main),
  };
  const source = generateEntryModule(true, [], [], {
    ...entryResolvedFixture,
    engine: { variant: "light", loop: "external" },
  });
  const body = bound(source).replace(/^bootstrap\(\)\.catch\(/m, "return bootstrap().catch(");
  await evaluate(body, imports, document);
  const engine = made[0];
  if (fatal.length > 0 || engine === undefined) {
    throw new Error(fatal.join("\n") || "the entry made no engine");
  }
  return engine;
}

/** Stop every engine the entries made, then rethrow the first failure. */
export async function stopEntries(): Promise<void> {
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
}

/** The `scenes` navigator of an engine the entry started. A missing one is the failure to read. */
export function navigatorOf(engine: GwenEngine): GwenSceneNavigator | undefined {
  return engine.tryInject("scenes");
}
