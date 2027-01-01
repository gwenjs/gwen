/**
 * The hook of `@gwenjs/app` speaks only after Node refused a file: each case is a game folder with
 * linked packages beside it, run by a plain Node process.
 */

import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { clean, lines, project, type Shape } from "./fixtures/node-fallback/game.js";
import { run, type Result } from "./fixtures/one-loader/run.js";

const TIMEOUT = 120_000;

afterEach(clean);

/** The values `each` gives for `items`, two at a time. */
async function pooled<T, R>(items: readonly T[], each: (item: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  for (let at = 0; at < items.length; at += 2) {
    done.push(...(await Promise.all(items.slice(at, at + 2).map(each))));
  }
  return done;
}

const HEAD = `import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
import { appendFileSync } from "node:fs";
const say = (line) => appendFileSync(process.env.LOG, line + "\\n");
`;

/** What Node cannot read: an import with no extension, then an enum. */
const HARD = 'import { L } from "./lab";\nenum Q { x = 1 }\nvoid [L, Q.x];\n';
const LAB = { "lab.ts": "export const L = 1;\n" };

/** A kit that says when it runs and what `setup()` got. `meta` read by the build says `ENTRY`. */
function leaf(hard: boolean, version = 1): Record<string, string> {
  const module = `${HEAD}${hard ? HARD : ""}say("EVAL b ${version}");
const kit = defineGwenModule({
  meta: { name: "b" },
  defaults: { n: 0, m: 0 },
  setup(options) { say("SETUP b ${version} " + JSON.stringify(options)); },
});
export default new Proxy(kit, {
  get(target, key) {
    if (key === "meta" && new Error().stack.includes("package-build")) say("ENTRY b ${version}");
    return target[key];
  },
});
`;
  return { ...LAB, "module.ts": module };
}

const BRING = (options: string) =>
  `modules: ${options} => ({ b: optionalModule(async () => (await import("b/module")).default(${
    options === "(options)" ? "{ n: options.n, m: 1 }" : "{ n: 1, m: 1 }"
  }), { package: "b" }) })`;

const kitA = (body: string): string =>
  `${HEAD}export default defineGwenModule({ meta: { name: "a" }, ${body} });\n`;

const SCENE_B = `import { defineScene } from "@gwenjs/core/scene";
import { bMark } from "b";
export const Main = defineScene("Main", () => { console.log(bMark); });
`;

function config(call: string, hard: boolean): Record<string, string> {
  const head = hard ? 'import { s } from "./settings";\nenum Q { x = 1 }\nvoid [s, Q.x];\n' : "";
  return {
    "gwen.config.ts": `import a from "a/module";\n${head}export default { modules: [${call}] };\n`,
    "settings.ts": "export const s = 1;\n",
  };
}

const evals = (root: string): number =>
  lines(root).filter((line) => line.startsWith("EVAL b ")).length;

const setups = (root: string): string[] =>
  lines(root)
    .filter((line) => line.startsWith("SETUP b "))
    .map((line) => line.slice(line.indexOf("{")));

it.runIf(__GWEN_DEV__)("optional cases", { timeout: TIMEOUT }, async () => {
  const kinds = ["ts linked", "js linked", "js installed"];
  const rows = kinds.flatMap((a) =>
    [false, true].flatMap((hard) => [false, true].map((bHard) => ({ a, hard, bHard }))),
  );
  const seen = await pooled(rows, async ({ a, hard, bHard }) => {
    const file = a.startsWith("ts") ? "module.ts" : "module.js";
    const kit = kitA(`${BRING("()")}, setup() {}`);
    const root = project({
      game: config("a({ modules: { b: { n: 5 } } })", hard),
      kits: { a: { [file]: kit }, b: leaf(bHard) },
      installed: a.endsWith("installed") ? ["a"] : [],
    });
    const built = await run(root, { run: "build" });
    const row = `${a} config:${hard ? "hard" : "plain"} b:${bHard ? "hard" : "plain"}`;
    return { row, error: built.error?.message, evals: evals(root), setups: setups(root) };
  });
  expect(seen).toEqual(
    seen.map(({ row }) => ({ row, error: undefined, evals: 1, setups: ['{"n":5,"m":1}'] })),
  );
  expect(seen).toHaveLength(12);
});

/** A hard file that says `REACHED <place>`. */
const reached = (place: string): Record<string, string> => ({
  [`${place}.ts`]: `import { say } from "./say";\nenum Q { x = 1 }\nsay("REACHED ${place}" + " " + Q.x);\n`,
});

const PLACES = ["modules", "setup", "hook", "validate", "features", "second", "own"];

it.runIf(__GWEN_DEV__)("lazy imports", { timeout: TIMEOUT }, async () => {
  const files = Object.assign({}, ...PLACES.map(reached)) as Record<string, string>;
  const say = `import { appendFileSync } from "node:fs";
export const say = (line: string) => appendFileSync(process.env.LOG ?? "", line + "\\n");
`;
  const kit = (second: string) => `${HEAD}import { loadB } from "./${second}";
export default defineGwenModule({
  meta: { name: "a" },
  modules: async () => {
    await import("./modules.ts");
    return { b: optionalModule(loadB, { package: "b" }) };
  },
  validate() { import("./validate.ts"); return []; },
  features: () => { import("./features.ts"); return []; },
  async setup(options, kit) {
    await import("./setup.ts");
    await import("./own.ts");
    kit.hook("build:done", async () => { await import("./hook.ts"); });
  },
});
`;
  const second = `export const loadB = async () => {
  await import("./second.ts");
  return (await import("b/module")).default();
};
`;
  const seen = await pooled(["module.ts", "module.js"], async (file) => {
    const loader = file.replace("module", "load");
    const root = project({
      game: config("a()", false),
      kits: {
        a: { ...files, "say.ts": say, [file]: kit(loader), [loader]: second },
        b: leaf(true),
      },
    });
    const built = await run(root, { run: "build" });
    const places = lines(root).filter((line) => line.startsWith("REACHED "));
    return { file, error: built.error?.message, places: [...new Set(places)].sort() };
  });
  const places = PLACES.map((place) => `REACHED ${place} 1`).sort();
  expect(seen).toEqual(seen.map(({ file }) => ({ file, error: undefined, places })));
});

/** What the restart of the dev server ran: the versions of `b` in the config and in the guard. */
function reload(root: string): { config: string; entry: string; n: string } {
  const step = lines(root).join("\n").split("STEP")[1] ?? "";
  const rows = step.split("\n").map((line) => line.split(" "));
  const of = (tag: string, at: number): string =>
    [...new Set(rows.filter(([t, name]) => t === tag && name === "b").map((l) => l[at]))].join();
  return { config: of("SETUP", 2), entry: of("ENTRY", 2), n: of("SETUP", 3) };
}

it.runIf(__GWEN_DEV__)("optional reloads", { timeout: TIMEOUT }, async () => {
  const kit = kitA(`defaults: { n: 0 }, ${BRING("(options)")}, setup() {}`);
  const rows = [
    { name: "plain-via-opt", bHard: false, installed: false, hard: false },
    { name: "hard-via-opt", bHard: true, installed: false, hard: false },
    { name: "hard-via-installed-opt", bHard: true, installed: true, hard: false },
    { name: "hard-cfghard-via-opt", bHard: true, installed: false, hard: true },
  ];
  const seen = await pooled(rows, async ({ name, bHard, installed, hard }) => {
    const root = project({
      game: {
        ...config("a({ n: 5 })", hard),
        "src/scenes/main.ts": SCENE_B,
      },
      kits: { a: { "module.js": kit }, b: leaf(bHard) },
      installed: installed ? ["a"] : [],
    });
    const done = await run(root, {
      run: "dev",
      restart: "fresh",
      steps: [
        {
          "../pkg/b/module.ts": leaf(bHard, 2)["module.ts"] ?? "",
          ...config("a({ n: 6 })", hard),
        },
      ],
    });
    return { name, error: done.error?.message, ...reload(root) };
  });
  expect(seen).toEqual(
    rows.map(({ name }) => ({
      name,
      error: undefined,
      config: "1",
      entry: "1",
      n: '{"n":6,"m":1}',
    })),
  );
});

/** A Vite plugin of the game that says what its own imports give. */
const probe = (body: string) => `import { appendFileSync } from "node:fs";
const say = (line) => appendFileSync(process.env.LOG, "PROBE " + line + "\\n");
export default { name: "probe", async closeBundle() { ${body} } };
`;

const probed = (root: string): string[] =>
  lines(root)
    .filter((line) => line.startsWith("PROBE "))
    .map((line) => line.slice("PROBE ".length));

it.runIf(__GWEN_DEV__)("silent hook", { timeout: TIMEOUT }, async () => {
  const loads = kitA('async setup() { say("PROBE " + (await import("./hard.ts")).value); }');
  const hard = project({
    game: {
      ...config("a()", false),
      "lazy.mjs": "export const value = 7;\n",
      "probe.mjs": probe(`
  say("lazy " + (await import("./lazy.mjs")).value);
  say(String(import.meta.resolve("./lazy.mjs").endsWith("/game/lazy.mjs")));
  await import("./gone.js").catch((error) => say(error.code));
`),
    },
    kits: {
      a: {
        "module.js": loads,
        "hard.ts": 'export enum Q { x = 1 }\nexport const value = "HARD";\n',
      },
    },
  });
  const hardBuilt = await run(hard, { run: "build" });
  expect({ error: hardBuilt.error?.message, probed: probed(hard) }).toEqual({
    error: undefined,
    probed: ["HARD", "lazy 7", "true", "ERR_MODULE_NOT_FOUND"],
  });

  const text = "export function plain() { /* enum E */ return 1; }";
  const easy = project({
    game: {
      ...config("a()", false),
      "plain.ts": `${text}\n`,
      "probe.mjs": probe('say((await import("./plain.ts")).plain.toString());'),
    },
    kits: { a: { "module.ts": kitA("setup() {}") } },
  });
  const easyBuilt = await run(easy, { run: "build" });
  expect({ error: easyBuilt.error?.message, probed: probed(easy) }).toEqual({
    error: undefined,
    probed: [text.slice("export ".length)],
  });
});

const REQUIRE = 'const p = require("node:path");\nexport default p;\n';

/** A file that stays refused when the kit is not listed, what is refused, and what is said of it */
const LIMITS = [
  {
    file: "lim.mts",
    files: { "lim.mts": REQUIRE },
    reason: "is not defined",
    said: "`require` is not defined in an ES module. Write `import` in its place.",
  },
  {
    file: "lim.ts",
    files: {
      "lim.ts": 'import { Iface } from "./types.ts";\nexport const v: Iface = 1;\n',
      "types.ts": "export type Iface = number;\n",
    },
    reason: "does not provide an export named 'Iface'",
    said:
      "The requested module './types.ts' does not provide an export named 'Iface'. " +
      "If `Iface` is a type, write `import type`.",
  },
  {
    file: "lim.ts",
    files: { "lim.ts": "enum Q { x = 1 }\nclass A { accessor x = 1 }\n" },
    reason: "decoratorAutoAccessors",
    said:
      "line 2: Support for the experimental syntax 'decoratorAutoAccessors' " +
      "isn't currently enabled (2:20): Rewrite that line.",
  },
];

/** Where a kit loads a file, and the code and the words of the error there */
const AT = {
  load: {
    body: (file: string) =>
      `modules: () => ({ b: optionalModule(async () => (await import("./${file}")).default(), { package: "b" }) }), setup() {}`,
    code: "APP:MODULE_LOAD_FAILED",
    told: 'brought by "a". Cause: ',
  },
  modules: {
    body: (file: string) =>
      `modules: async () => { await import("./${file}"); return {}; }, setup() {}`,
    code: "APP:CONFIG_INVALID",
    told: 'modules() of "a" threw: ',
  },
  setup: {
    body: (file: string) => `async setup() { await import("./${file}"); }`,
    code: "APP:MODULE_SETUP_FAILED",
    told: 'Module "a" setup() threw: ',
  },
  hook: {
    body: (file: string) =>
      `setup(_o, kit) { kit.hook("build:done", async () => { await import("./${file}"); }); }`,
    code: "APP:MODULE_LOAD_FAILED",
    told: 'Module "a" hook "build:done" threw: ',
  },
};

/** The error and its causes */
function chain(error: Result["error"] | null): NonNullable<Result["error"]>[] {
  return error ? [error, ...chain(error.cause)] : [];
}

const kitAt = (body: string, files: Readonly<Record<string, string>>): Shape => ({
  game: config("a()", false),
  kits: { a: { ...files, "module.js": kitA(body) }, b: leaf(false) },
});

it.runIf(__GWEN_DEV__)("kit limits", { timeout: TIMEOUT }, async () => {
  const rows = Object.entries(AT).flatMap(([place, at]) =>
    LIMITS.map((limit) => ({ place, ...at, ...limit })),
  );
  await pooled(rows, async ({ place, body, code, told, file, files, reason, said }) => {
    const root = project(kitAt(body(file), files));
    const { error } = await run(root, { run: "build" });
    const own = chain(error).find((each) => each.message.includes(code));
    const at = `${place}: ${reason}\n${error?.message}`;
    expect(own, at).toBeDefined();
    const message = own?.message ?? "";
    expect(message, at).toContain(`${told}${join(root, "../pkg/a", file)}: ${said}`);
    expect(message.split(reason), at).toHaveLength(2);
    if (place === "modules") expect(own?.cause, at).toBeNull();
    else expect(own?.cause?.message, at).toContain(reason);
  });
  // Another error of a hook goes out as it did
  const body = 'setup(_o, kit) { kit.hook("build:done", () => { throw new Error("own"); }); }';
  const { error } = await run(project(kitAt(body, {})), { run: "build" });
  expect(chain(error).at(-1)?.message).toBe("own");
  expect(chain(error).some((each) => each.message.includes("APP:"))).toBe(false);
});

it.runIf(__GWEN_DEV__)("validate loads or exits 1", { timeout: TIMEOUT }, async () => {
  const files = { "hard.ts": "export enum Q { x = 1 }\n", "lim.ts": REQUIRE };
  // Awaited in `setup`, the refusal of the same file is said with its words
  const awaited = kitAt('async setup() { await import("./lim.ts"); }', files);
  const { error } = await run(project(awaited), { run: "build" });
  expect(error?.message).toContain("Write `import` in its place.");
  for (const place of ["validate()", "features: () =>"]) {
    const body = (file: string, then: string) =>
      `${place} { import("./${file}")${then}; return []; }, setup() {}`;
    const good = project(kitAt(body("hard.ts", '.then(() => say("PROBE LOADED"))'), files));
    const built = await run(good, { run: "build", mayDie: true });
    const seen = { died: built.died?.code, error: built.error?.message, probed: probed(good) };
    expect(seen, place).toEqual({ died: undefined, error: undefined, probed: ["LOADED"] });
    const bad = await run(project(kitAt(body("lim.ts", ""), files)), {
      run: "build",
      mayDie: true,
    });
    expect(bad.died?.code, place).toBe(1);
    expect(bad.died?.stderr, place).toContain("require is not defined");
  }
});

it.runIf(__GWEN_DEV__)("game bytes", { timeout: TIMEOUT }, async () => {
  const kit = kitA(`${BRING("()")}, setup() {}`);
  const [easy, hard] = await pooled([false, true], async (bHard) => {
    const root = project({
      game: {
        ...config("a()", false),
        "src/scenes/main.ts": SCENE_B,
      },
      kits: { a: { "module.js": kit }, b: leaf(bHard) },
    });
    return run(root, { run: "build" });
  });
  expect([easy?.error?.message, hard?.error?.message]).toEqual([undefined, undefined]);
  expect(hard?.code).toBe(easy?.code);
});

const DEV = fileURLToPath(new URL("fixtures/node-fallback/dev.mjs", import.meta.url));
const SOURCES_HOOK = new URL("fixtures/one-loader/register.mjs", import.meta.url).href;

/** What `dev.mjs` says of two dev servers of one process on the games at `roots`. */
async function twoServers(roots: readonly string[], log: string, old: boolean): Promise<unknown> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("VITEST") && key !== "NODE_ENV" && key !== "NODE_OPTIONS",
    ),
  );
  const server = spawn(
    process.execPath,
    ["--import", SOURCES_HOOK, DEV, JSON.stringify({ roots, old })],
    { cwd: roots[0], env: { ...env, GWEN_DEV: String(__GWEN_DEV__), LOG: log } },
  );
  let out = "";
  let err = "";
  server.stdout.on("data", (chunk: Buffer) => (out += String(chunk)));
  server.stderr.on("data", (chunk: Buffer) => (err += String(chunk)));
  await new Promise((done) => server.on("close", done));
  const last = out.trim().split("\n").at(-1) ?? "";
  if (!last.startsWith("{")) throw new Error(`The child said nothing.\n${out}\n${err}`);
  return JSON.parse(last);
}

/** Two games, each with a kit that imports a file Node will refuse. */
const twoGames = (): string[] =>
  ["one", "two"].map((name) =>
    project({
      game: config("a()", true),
      kits: {
        a: {
          "module.js": kitA('async setup() { say("PROBE " + (await import("./hard.ts")).value); }'),
          "hard.ts": `export enum Q { x = 1 }\nexport const value = "${name}";\n`,
        },
      },
    }),
  );

/** One side of `two dev servers`: what `dev.mjs` says, and what the kits said. */
async function side(old: boolean): Promise<unknown> {
  const roots = twoGames();
  const log = join(roots[0] ?? "", "../servers.log");
  writeFileSync(log, "");
  const told = await twoServers(roots, log, old);
  return { told, said: [...new Set(readFileSync(log, "utf8").trim().split("\n"))].sort() };
}

it.runIf(__GWEN_DEV__)("two dev servers", { timeout: TIMEOUT }, async () => {
  // Any `load` hook breaks the `import()` of CommonJS on an old Node. A good one keeps its hook.
  const [major = 0, minor = 0, patch = 0] = process.versions.node.split(".").map(Number);
  const node = major * 1_000_000 + minor * 1000 + patch;
  const realOld =
    node < 22_022_003 ||
    (node >= 24_000_000 && node < 24_011_001) ||
    (node >= 25_000_000 && node < 25_001_000);
  // From these, Node calls `load` before the microtask an old Node needs: none can be played there.
  const eager = (node >= 24_012_000 && node < 25_000_000) || node >= 25_002_000;
  const noGood = `not played: Node ${process.versions.node} is old`;
  const noOld = `not played: Node ${process.versions.node} calls load before a microtask`;
  const said = ["PROBE one", "PROBE two"];
  const [old, good] = await Promise.all([
    eager ? noOld : side(true),
    realOld ? noGood : side(false),
  ]);
  expect({ old, good }).toEqual({
    old: eager ? noOld : { told: { registered: expect.any(Number), left: 0 }, said },
    good: realOld ? noGood : { told: { registered: 1, left: 1 }, said },
  });
});
