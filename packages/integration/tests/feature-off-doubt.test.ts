/**
 * `features.prefabInit: false` with an `init` the build cannot read: a real `vite build` of a game
 * with the public `gwen()` passes and warns, with the line of the source. Needs `pnpm build:ts`.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { gwen } from "@gwenjs/vite";
import { build, createLogger } from "vite";
import { afterEach, describe, expect, it } from "vitest";

const PKG = fileURLToPath(new URL("../", import.meta.url));
/** A string of the engine code that runs a prefab `init`: in the bundle only with `prefabInit`. */
const INIT_CODE = "which the prefab does not hold";
const OFF = ", features: { prefabInit: false }";

const HEAD = `import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { Hp } from "../components";
`;
/** Lines the compiler drops: a line of the source is not the same line of the compiled text. */
const DROPPED = `
interface Shot {
  hp: number;
  x: number;
}

// The options of the prefab.

`;
const OPTIONS = `{
  init: (p: Shot, set) => {
    set(Hp, { hp: p.hp });
    set.at(p.x, 0);
  },
}`;

const actorOf = (name: string, body: string): string =>
  `${HEAD}${body}export const ${name}Actor = defineActor(${name}Prefab, () => ({}));\n`;
/** `init` given through a variable. */
const variable = (name: string, above = ""): string =>
  actorOf(
    name,
    `${DROPPED}${above}const options = ${OPTIONS};
export const ${name}Prefab = definePrefab([Hp], options);
`,
  );
/** `init` given through a helper. */
const HELPER = actorOf(
  "Bullet",
  `${DROPPED}const make = (options: object) => definePrefab([Hp], options);
export const BulletPrefab = make(${OPTIONS});
`,
);
const IN_PLACE = actorOf(
  "Bullet",
  `${DROPPED}export const BulletPrefab = definePrefab([Hp], ${OPTIONS});\n`,
);
const NO_INIT = actorOf("Bullet", `export const BulletPrefab = definePrefab([Hp]);\n`);

/** The 1-based line of the source that holds the call. */
const callLine = (source: string): number =>
  source.split("\n").findIndex((line) => line.includes("definePrefab([")) + 1;

/** The warning of the doubt at `file:line`, up to what the scan saw. */
const seenAt = (file: string, line: number): string =>
  `At ${file}:${line}: a prefab \`init\` (engine): options the scan cannot read.`;

const scene = (names: readonly string[]): string =>
  [
    `import { useActor } from "@gwenjs/core/actor";`,
    `import { defineScene, onEnter } from "@gwenjs/core/scene";`,
    ...names.map((name) => `import { ${name}Actor } from "../actors/${name}";`),
    `export const GameScene = defineScene("Game", () => {`,
    ...names.map((name) => `  const ${name.toLowerCase()} = useActor(${name}Actor);`),
    `  onEnter(() => {`,
    ...names.map((name) => `    ${name.toLowerCase()}.spawn({ hp: 3, x: 10 });`),
    `  });`,
    `});`,
    ``,
  ].join("\n");

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** The text of every script under `dir`. */
function scriptsOf(dir: string): string {
  let text = "";
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) text += scriptsOf(file);
    else if (file.endsWith(".js")) text += readFileSync(file, "utf8");
  }
  return text;
}

/** The plugin code of each error of a failed build. Vite wraps plugin errors in an aggregate. */
function codesOf(failure: unknown): unknown[] {
  if (typeof failure !== "object" || failure === null) return [];
  const errors: unknown[] =
    "errors" in failure && Array.isArray(failure.errors) ? failure.errors : [failure];
  return errors.map((error) =>
    typeof error === "object" && error !== null && "pluginCode" in error
      ? error.pluginCode
      : String(error),
  );
}

/** Builds a game of these actors for production. Gives the warnings of `gwen:features`. */
async function buildGame(
  actors: Readonly<Record<string, string>>,
  features = "",
): Promise<{ warnings: string[]; errors: unknown[]; code: string }> {
  const root = mkdtempSync(path.join(PKG, ".flag-doubt-game-"));
  roots.push(root);
  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write("package.json", JSON.stringify({ name: "flag-doubt-game", type: "module" }));
  write(
    "gwen.config.ts",
    `import { defineConfig } from "@gwenjs/app";\nexport default defineConfig({ engine: { maxEntities: 100 }${features} });\n`,
  );
  write(
    "src/components.ts",
    `import { defineComponent, Types } from "@gwenjs/core";\nexport const Hp = defineComponent({ name: "Hp", schema: { hp: Types.f32 } });\n`,
  );
  for (const [name, source] of Object.entries(actors)) write(`src/actors/${name}.ts`, source);
  write("src/scenes/GameScene.ts", scene(Object.keys(actors)));
  write(
    ".gwen/index.html",
    `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  );
  const warnings: string[] = [];
  const logger = createLogger("silent");
  logger.warn = (message) => {
    const text = stripVTControlCharacters(message);
    if (text.includes("[gwen:features]")) warnings.push(text);
  };
  logger.warnOnce = logger.warn;
  const failure: unknown = await build({
    root,
    configFile: false,
    mode: "production",
    customLogger: logger,
    plugins: [gwen()],
    build: {
      outDir: "dist",
      rollupOptions: { input: { index: path.join(root, ".gwen/index.html") } },
    },
  }).then(
    () => undefined,
    (error: unknown) => error,
  );
  const errors = codesOf(failure);
  return { warnings, errors, code: errors.length > 0 ? "" : scriptsOf(path.join(root, "dist")) };
}

/** A build passed, left the `init` code out and warned once about `source`. */
function expectWarned(result: Awaited<ReturnType<typeof buildGame>>, source: string): void {
  expect(result.errors).toEqual([]);
  expect(result.code).not.toContain(INIT_CODE);
  expect(result.warnings).toHaveLength(1);
  expect(result.warnings[0]).toContain(`[gwen:features] "prefabInit" is false`);
  expect(result.warnings[0]).toContain(seenAt("src/actors/Bullet.ts", callLine(source)));
  expect(result.warnings[0]).toContain("The code of the feature is left out of the build.");
  expect(result.warnings[0]).toContain("write `init` in the call, or remove the flag.");
}

describe("features.prefabInit false with a doubtful use", { timeout: 120_000 }, () => {
  it("warns for a variable init", async () => {
    const source = variable("Bullet");
    expectWarned(await buildGame({ Bullet: source }, OFF), source);
  });

  it("warns for a helper init", async () => {
    expectWarned(await buildGame({ Bullet: HELPER }, OFF), HELPER);
  });

  it("fails in place, warns by variable", async () => {
    const inPlace = await buildGame({ Bullet: IN_PLACE }, OFF);
    expect(inPlace.errors).toEqual(["VITE:FEATURE_OFF"]);
    expect(inPlace.warnings).toEqual([]);
    const source = variable("Bullet");
    expectWarned(await buildGame({ Bullet: source }, OFF), source);
  });

  it("keeps init unset, warns false", async () => {
    const source = variable("Bullet");
    const unset = await buildGame({ Bullet: source });
    expect(unset.errors).toEqual([]);
    expect(unset.code).toContain(INIT_CODE);
    expect(unset.warnings).toEqual([]);
    expectWarned(await buildGame({ Bullet: source }, OFF), source);
  });

  it("silent with no init, warns with one", async () => {
    const none = await buildGame({ Bullet: NO_INIT }, OFF);
    expect(none.errors).toEqual([]);
    expect(none.warnings).toEqual([]);
    const source = variable("Bullet");
    expectWarned(await buildGame({ Bullet: source }, OFF), source);
  });

  it("warns once for two files", async () => {
    const bullet = variable("Bullet");
    const rocket = variable("Rocket", "// One more line.\n// And another.\n");
    const result = await buildGame({ Bullet: bullet, Rocket: rocket }, OFF);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    // One of the two files, with its own line.
    const named = [
      seenAt("src/actors/Bullet.ts", callLine(bullet)),
      seenAt("src/actors/Rocket.ts", callLine(rocket)),
    ].filter((text) => result.warnings[0]?.includes(text));
    expect(named).toHaveLength(1);
  });
});
