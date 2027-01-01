/**
 * `gwen.config.ts` and the `./module` entry of a package are read by Node, then by jiti after any
 * error of Node. Each case is a game folder with linked packages beside it, run by a plain Node
 * process (`fixtures/one-loader/run.ts`).
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { run } from "./fixtures/one-loader/run.js";

const TIMEOUT = 120_000;

const bases: string[] = [];

afterEach(() => {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
});

interface Kit {
  /** `module.js`, else `module.ts`. */
  readonly js?: boolean;
  /** What Node cannot read: no extension, `./lab.js` written for `lab.ts`, or an enum. */
  readonly hard?: "noext" | "jsext" | "enum";
  /** Lines of the entry that run after it counted itself. */
  readonly top?: string;
  /** The kit it brings, with its own `n`. */
  readonly brings?: string;
  /** Installed in the `node_modules` of the game, else linked there. */
  readonly installed?: boolean;
  /** The whole entry, when it is not a module definition. */
  readonly source?: string;
  /** The file `exports["./module"]` names, when it is not the written one. */
  readonly entry?: string;
}

const HARD = {
  noext: 'import { L } from "./lab";\nvoid L;\n',
  jsext: 'import { L } from "./lab.js";\nvoid L;\n',
  enum: "enum L { x = 1 }\nvoid L.x;\n",
};

/**
 * The entry of the kit `name`. It logs `EVAL` when it runs, `SETUP` with its options, and `ENTRY`
 * when the build of a package is read from it, each with `version`.
 */
function kitSource(name: string, kit: Kit, version = 1): string {
  const { brings } = kit;
  return `import { defineGwenModule } from "@gwenjs/kit/module";
import { appendFileSync } from "node:fs";
${kit.hard === undefined ? "" : HARD[kit.hard]}${brings ? `import brought from "${brings}/module";\n` : ""}
const say = (line) => appendFileSync(process.env.LOG, line + "\\n");
say("EVAL ${name} ${version}");
${kit.top ?? ""}
const kit = defineGwenModule({
  meta: { name: "${name}" },
  defaults: { n: ${brings ? 1 : 0}, m: 0 },
  ${brings ? `modules: (options) => ({ ${brings}: brought({ n: options.n, m: 1 }) }),` : ""}
  setup(options) { say("SETUP ${name} ${version} " + JSON.stringify(options)); },
});
export default new Proxy(kit, {
  get(target, key) {
    if (key === "meta" && new Error().stack.includes("package-build")) say("ENTRY ${name} ${version}");
    return target[key];
  },
});
`;
}

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

interface ConfigShape {
  /** The config imports `./settings`, `./extra.js` and an enum. */
  readonly hard?: boolean;
  readonly n?: number;
  readonly top?: string;
}

/** A config that lists `listed`. A kit that brings another gets `n` only when asked. */
function configSource(listed: readonly string[], shape: ConfigShape = {}): string {
  const imports = listed.map((name) => `import ${name} from "${name}/module";`).join("\n");
  const calls = listed.map((name) => {
    if (name !== "a") return `${name}({ n: ${shape.n ?? 5} })`;
    return shape.n === undefined ? "a()" : `a({ n: ${shape.n} })`;
  });
  const hard = shape.hard
    ? 'import { s } from "./settings";\nimport { t } from "./extra.js";\nenum Q { x = 1 }\n'
    : "const s = 1;\nconst t = 2;\nconst Q = { x: 1 };\n";
  return `import { defineConfig } from "@gwenjs/app";
${imports}
${hard}${shape.top ?? ""}
export default defineConfig({ modules: [${calls.join(", ")}], engine: { maxEntities: s + t + Q.x } });
`;
}

interface Game {
  readonly listed?: readonly string[];
  /** The kits the scene imports. */
  readonly scene?: readonly string[];
  readonly config?: ConfigShape;
}

const mark = (name: string): string => `${name.toUpperCase()}MARK`;

/** A game folder, its packages beside it. Returns the folder of the game. */
function game(kits: Readonly<Record<string, Kit>>, options: Game = {}): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-one-loader-")));
  bases.push(base);
  const root = join(base, "game");
  const scene = options.scene ?? [];
  write(join(root, "package.json"), '{ "name": "game", "type": "module" }');
  write(join(root, "index.html"), '<script type="module" src="/@gwenjs/gwen-entry"></script>');
  write(join(root, "settings.ts"), "export const s = 1;\n");
  write(join(root, "extra.ts"), "export const t = 2;\n");
  write(join(root, "gwen.config.ts"), configSource(options.listed ?? [], options.config));
  write(
    join(root, "src/scenes/main.ts"),
    `import { defineScene } from "@gwenjs/core/scene";
${scene.map((name) => `import { ${name}Mark } from "${name}";`).join("\n")}
export const Main = defineScene("Main", () => {
  console.log(${scene.map((name) => `${name}Mark`).join(", ")});
});
`,
  );
  mkdirSync(join(root, "node_modules"));
  for (const [name, kit] of Object.entries(kits)) {
    const folder = join(base, "pkg", name);
    const file = kit.js ? "module.js" : "module.ts";
    const exports = { ".": "./index.ts", "./module": `./${kit.entry ?? file}` };
    write(
      join(folder, "package.json"),
      JSON.stringify({ name, version: "1.0.0", type: "module", exports }),
    );
    write(join(folder, "index.ts"), `export const ${name}Mark: string = "${mark(name)}";\n`);
    write(join(folder, "lab.ts"), "export const L = 1;\n");
    write(join(folder, file), kit.source ?? kitSource(name, kit));
    if (kit.brings !== undefined) {
      mkdirSync(join(folder, "node_modules"), { recursive: true });
      symlinkSync(join(base, "pkg", kit.brings), join(folder, "node_modules", kit.brings));
    }
  }
  for (const [name, kit] of Object.entries(kits)) {
    const from = join(base, "pkg", name);
    const to = join(root, "node_modules", name);
    if (kit.installed) cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    else symlinkSync(from, to);
  }
  return root;
}

function lines(root: string, file = "kits.log"): string[] {
  const log = join(root, "..", file);
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
}

/** How many times the top of the kit `name` ran. */
const evals = (root: string, name: string): number =>
  lines(root).filter((line) => line.startsWith(`EVAL ${name} `)).length;

/** The options of each `setup()` of the kit `name`. */
const setups = (root: string, name: string): string[] =>
  lines(root)
    .filter((line) => line.startsWith(`SETUP ${name} `))
    .map((line) => line.slice(line.indexOf("{")));

/** The values `run` gives for `items`, two at a time. */
async function pooled<T, R>(items: readonly T[], each: (item: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  for (let at = 0; at < items.length; at += 2) {
    done.push(...(await Promise.all(items.slice(at, at + 2).map(each))));
  }
  return done;
}

const BLOW = 'throw new Error("kit blew");';

it("hard kits", { timeout: TIMEOUT }, async () => {
  const root = game(
    {
      n: { hard: "noext" },
      j: { hard: "jsext" },
      e: { hard: "enum", brings: "c" },
      c: { hard: "noext" },
    },
    { listed: ["n", "j", "e"], scene: ["n", "j", "e"], config: { hard: true } },
  );

  const loaded = await run(root, { run: "load", loads: [{}, { fresh: true }] });
  expect(loaded.loads?.map((load) => load.config?.engine?.maxEntities)).toEqual([4, 4]);

  const built = await run(root, { run: "build" });
  expect(built.error).toBeUndefined();
  for (const name of ["n", "j", "e"]) expect(built.code).toContain(mark(name));

  // `loadDefaultModule` is asked the packages of the framework only.
  const asked = lines(root, "asked.log");
  expect(asked.filter((id) => id.endsWith("/module"))).toContain("@gwenjs/core/tween/module");
  expect(asked.filter((id) => !/^(@gwenjs\/|node:|\.)/.test(id))).toEqual([]);
});

// The readers do not read `__GWEN_DEV__` and each test starts Node processes: from here, `dev` only
it.runIf(__GWEN_DEV__)("run once", { timeout: TIMEOUT }, async () => {
  const root = game(
    {
      p: { js: true, installed: true },
      b: { hard: "noext" },
      a: { js: true, brings: "c" },
      c: { hard: "enum" },
    },
    { listed: ["p", "b", "a"], scene: ["p", "b", "a", "c"] },
  );
  const built = await run(root, { run: "build" });
  const counts = ["p", "b", "a", "c"].map((name) => evals(root, name));
  expect({ error: built.error, counts }).toEqual({ error: undefined, counts: [1, 1, 1, 1] });
});

it.runIf(__GWEN_DEV__)("scene throw", { timeout: TIMEOUT }, async () => {
  for (const js of [false, true]) {
    const root = game({ b: { js, top: BLOW } }, { scene: ["b"] });
    const { error } = await run(root, { run: "build" });
    const file = join(root, "../pkg/b", js ? "module.js" : "module.ts");
    expect(error?.message).toContain("APP:MODULE_LOAD_FAILED");
    expect(error?.message).toContain('package "b"');
    expect(error?.message).toContain(file);
    expect(error?.message).toContain("kit blew");
    // The build of Vite wraps the error of the package, whose cause is the one of the kit.
    expect(error?.cause?.cause?.message).toBe("kit blew");
  }
});

it.runIf(__GWEN_DEV__)("matrix", { timeout: TIMEOUT }, async () => {
  const rows = [["b"], ["a"], ["a", "b"]].flatMap((listed) =>
    [false, true].flatMap((bHard) => [false, true].map((hard) => ({ listed, bHard, hard }))),
  );
  // A config Node cannot read, with a plain `b` listed and brought: see `hard config once`.
  const once = rows.filter((row) => !(row.listed.length === 2 && row.hard && !row.bHard));
  const seen = await pooled(once, async ({ listed, bHard, hard }) => {
    const kits = { a: { js: true, brings: "b" }, b: bHard ? { hard: "enum" as const } : {} };
    const row = `${listed.join("+")} b:${bHard ? "hard" : "plain"} config:${hard ? "hard" : "plain"}`;
    const root = game(kits, { listed, scene: ["b"], config: { hard } });
    const built = await run(root, { run: "build" });
    const build = built.ok ? evals(root, "b") : built.error?.message.slice(0, 80);
    const started = await run(root, { run: "dev" });
    const dev = started.ok ? evals(root, "b") : started.error?.message.slice(0, 80);
    return { row, build, dev };
  });
  expect(seen).toEqual(seen.map(({ row }) => ({ row, build: 1, dev: 1 })));
  expect(seen).toHaveLength(11);
});

it.runIf(__GWEN_DEV__)("config throw", { timeout: TIMEOUT }, async () => {
  const failed = async (kits: Record<string, Kit>, listed: string[], config?: ConfigShape) => {
    const root = game(kits, { listed, ...(config && { config }) });
    const loaded = await run(root, { run: "load", loads: [{}] });
    return { root, error: loaded.loads?.[0]?.error };
  };
  const framework = 'import { defineActor } from "@gwenjs/core/actor";\ndefineActor(null, null);';
  const cases: [Record<string, Kit>, string[], string, string][] = [
    [{ b: { top: BLOW } }, ["b"], "b", "module.ts"],
    [{ b: { js: true, top: BLOW } }, ["b"], "b", "module.js"],
    [{ b: { hard: "noext", top: BLOW } }, ["b"], "b", "module.ts"],
    [{ a: { js: true, brings: "b" }, b: { top: BLOW } }, ["a"], "b", "module.ts"],
    [{ b: { js: true, top: framework } }, ["b"], "b", "module.js"],
  ];
  for (const [kits, listed, kit, file] of cases) {
    const { root, error } = await failed(kits, listed);
    expect(error?.code).toBe("APP:CONFIG_LOAD_FAILED");
    expect(error?.message).toContain(
      `Thrown by the package "${kit}", in ${join(root, "../pkg", kit, file)}.`,
    );
    // One text, told once: the cause is the error of jiti.
    if (kits[kit]?.top === BLOW && kits[kit].hard === undefined) {
      expect(error?.message.split("kit blew")).toHaveLength(2);
      expect(error?.cause?.stack).toContain("jiti");
    }
  }
  // A throw of the game itself names no package.
  const own = await failed({ b: {} }, ["b"], { top: 'throw new Error("game blew");' });
  expect(own.error?.message).toContain("game blew.");
  expect(own.error?.message).not.toContain("Thrown by");
});

it.runIf(__GWEN_DEV__)("named only", { timeout: TIMEOUT }, async () => {
  const source = 'import { L } from "./lab";\nvoid L;\nexport const meta = { name: "b" };\n';
  const root = game({ b: { source } }, { scene: ["b"] });
  const built = await run(root, { run: "build" });
  expect(built.error).toBeUndefined();
  expect(built.code).toContain(mark("b"));
});

it.runIf(__GWEN_DEV__)("unreadable throw", { timeout: TIMEOUT }, async () => {
  // Node refuses `dep/lib`, a package with no `exports`, and jiti runs the file until it throws.
  const kits = { b: { top: `import "dep/lib";\n${BLOW}` } };
  const depending = (options: Game): string => {
    const root = game(kits, options);
    const dep = join(root, "../pkg/b/node_modules/dep");
    write(join(dep, "package.json"), '{ "name": "dep", "version": "1.0.0" }');
    write(join(dep, "lib.js"), "");
    return root;
  };
  const loaded = await run(depending({ listed: ["b"] }), { run: "load", loads: [{}] });
  const scene = await run(depending({ scene: ["b"] }), { run: "build" });
  // A build of Vite wraps the error of the package.
  for (const error of [loaded.loads?.[0]?.error, scene.error?.cause]) {
    expect(error?.message).toContain("kit blew");
    expect(error?.cause?.code).toBe("ERR_MODULE_NOT_FOUND");
  }
  // The documented fix of `APP:CONFIG_LOAD_FAILED` says the same of its `cause`.
  const table = readFileSync(new URL("../../app/errors.table.json", import.meta.url), "utf8");
  expect(table).toContain(
    "When the file threw, the message holds that error and `cause` is it, unless Node could not read the file for another reason: `cause` is then the error of Node.",
  );
  expect(table).toContain(
    "Quand le fichier a levé, le message contient cette erreur et `cause` est cette erreur, sauf si Node n'a pas pu lire le fichier pour une autre raison : `cause` est alors l'erreur de Node.",
  );
});

it.runIf(__GWEN_DEV__)("missing file", { timeout: TIMEOUT }, async () => {
  const config = game({}, { config: { top: 'import "./nope";' } });
  const loaded = await run(config, { run: "load", loads: [{}] });
  const entry = game({ b: { entry: "gone.js" } }, { scene: ["b"] });
  const scene = await run(entry, { run: "build" });
  for (const error of [loaded.loads?.[0]?.error, scene.error?.cause]) {
    // The text of jiti, which says no importer. The one of Node is the cause.
    expect(error?.message).toContain("Cannot find module");
    expect(error?.message).not.toContain("imported from");
    expect(error?.cause?.code).toBe("ERR_MODULE_NOT_FOUND");
  }
});

it.runIf(__GWEN_DEV__)("hard config once", { timeout: TIMEOUT }, async () => {
  const root = game(
    { a: { js: true, brings: "b" }, b: {} },
    { listed: ["a", "b"], scene: ["b"], config: { hard: true } },
  );
  const built = await run(root, { run: "build" });
  expect({ error: built.error, evals: evals(root, "b") }).toEqual({ error: undefined, evals: 1 });
  expect(setups(root, "b")).toEqual(['{"n":5,"m":1}']);
  await run(root, { run: "dev" });
  expect(evals(root, "b")).toBe(1);
});

it.runIf(__GWEN_DEV__)("double runs", { timeout: TIMEOUT }, async () => {
  const root = game({ b: { top: 'require("node:path");' } }, { listed: ["b"], scene: ["b"] });
  const built = await run(root, { run: "build" });
  expect(built.error).toBeUndefined();
  expect({ evals: evals(root, "b"), setups: setups(root, "b") }).toEqual({
    evals: 2,
    setups: ['{"n":5,"m":0}'],
  });
  expect(built.code?.split(mark("b"))).toHaveLength(2);
  await run(root, { run: "dev" });
  expect({ evals: evals(root, "b"), setups: setups(root, "b") }).toEqual({
    evals: 2,
    setups: ['{"n":5,"m":0}'],
  });
  const thrown = game({ b: { top: BLOW } }, { scene: ["b"] });
  await run(thrown, { run: "build" });
  expect(evals(thrown, "b")).toBe(2);
});

/** What each restart of the dev server ran: the versions of `b` in the config and in the guard. */
function reloads(root: string): { config: string; entry: string; n: string }[] {
  const steps = lines(root)
    .join("\n")
    .split("STEP")
    .slice(1)
    .map((step) => step.split("\n").map((line) => line.split(" ")));
  return steps.map((step) => {
    const of = (tag: string, at: number): string =>
      [...new Set(step.filter(([t, name]) => t === tag && name === "b").map((l) => l[at]))].join();
    return { config: of("SETUP", 2), entry: of("ENTRY", 2), n: of("SETUP", 3) };
  });
}

interface Row {
  readonly name: string;
  readonly listed: "a" | "b";
  readonly b: Kit;
  readonly installedA?: boolean;
  /** The config saved at a step is one Node can read, whatever the first one was. */
  readonly savedPlain?: boolean;
}

/** The files of a step: `b` at `version`, then the config saved with `n`. */
function step(row: Row, version: number, config: ConfigShape, b: Kit = row.b) {
  return {
    "../pkg/b/module.ts": kitSource("b", b, version),
    "gwen.config.ts": configSource([row.listed], { ...config, n: 4 + version }),
  };
}

/** The dev server of `row`, restarted once per entry of `steps`. */
async function reloaded(
  row: Row,
  restart: "fresh" | "config-file",
  steps: readonly (readonly [number, Kit?])[],
): Promise<string> {
  // A restart with a new `gwen()` reads anew what Node cannot read: that config is hard.
  const config = { hard: restart === "config-file" };
  const kits: Record<string, Kit> = { b: row.b };
  if (row.listed === "a") {
    kits["a"] = { js: true, brings: "b", ...(row.installedA && { installed: true }) };
  }
  const root = game(kits, { listed: [row.listed], scene: ["b"], config: { ...config, n: 5 } });
  const done = await run(root, {
    run: "dev",
    restart,
    steps: steps.map(([version, b]) =>
      step(row, version, row.savedPlain ? { hard: false } : config, b),
    ),
  });
  expect(done.error).toBeUndefined();
  return root;
}

const MODES = ["fresh", "config-file"] as const;
const HARD_B: Row = { name: "listed hard", listed: "b", b: { hard: "enum" } };
const PLAIN_B: Row = { name: "listed plain", listed: "b", b: {} };

it.runIf(__GWEN_DEV__)("reload rows", { timeout: TIMEOUT }, async () => {
  const rows: Row[] = [
    PLAIN_B,
    HARD_B,
    // Node read it: no reload reads it again, in the config or in the guard.
    { name: "brought plain", listed: "a", b: {} },
  ];
  const cases = [
    ...MODES.flatMap((restart) => rows.map((row) => ({ restart, row }))),
    // A config only jiti reads, saved as one Node reads: the guard must drop the kit jiti holds.
    {
      restart: "config-file" as const,
      row: { ...PLAIN_B, name: "listed plain, config made plain", savedPlain: true },
    },
  ];
  const seen = await pooled(cases, async ({ restart, row }) => {
    const root = await reloaded(row, restart, [[2]]);
    return { case: `${restart} ${row.name}`, ...reloads(root)[0] };
  });
  expect(seen).toEqual(
    cases.map(({ restart, row }) => {
      const version = row.name === "brought plain" ? "1" : "2";
      const n = row.listed === "a" ? '{"n":6,"m":1}' : '{"n":6,"m":0}';
      return { case: `${restart} ${row.name}`, config: version, entry: version, n };
    }),
  );
});

const BROUGHT: Row = { name: "brought hard", listed: "a", b: { hard: "noext" } };

it.runIf(__GWEN_DEV__)("reload brought once", { timeout: TIMEOUT }, async () => {
  // Node brings `b` and keeps it: a reload reads the config again, not `b`.
  const cases = MODES.flatMap((restart) =>
    [false, true].map((installedA) => ({ restart, installedA })),
  );
  const seen = await pooled(cases, async ({ restart, installedA }) => {
    const root = await reloaded({ ...BROUGHT, installedA }, restart, [[2]]);
    return reloads(root)[0];
  });
  expect(seen).toEqual(cases.map(() => ({ config: "1", entry: "1", n: '{"n":6,"m":1}' })));
});

it.runIf(__GWEN_DEV__)("reload unchanged restart", { timeout: TIMEOUT }, async () => {
  // A restart with nothing saved keeps what the one before read.
  const seen = await pooled([HARD_B, BROUGHT], async (row) => {
    const config = { hard: true };
    const kits: Record<string, Kit> = { b: row.b };
    if (row.listed === "a") kits["a"] = { js: true, brings: "b" };
    const root = game(kits, { listed: [row.listed], scene: ["b"], config: { ...config, n: 5 } });
    const steps = [step(row, 2, config), {}];
    const done = await run(root, { run: "dev", restart: "config-file", steps });
    expect(done.error).toBeUndefined();
    return reloads(root);
  });
  const listed = { config: "2", entry: "2", n: '{"n":6,"m":0}' };
  const brought = { config: "1", entry: "1", n: '{"n":6,"m":1}' };
  expect(seen).toEqual([
    [listed, listed],
    [brought, brought],
  ]);
});

it.runIf(__GWEN_DEV__)("reload twice", { timeout: TIMEOUT }, async () => {
  for (const restart of MODES) {
    const root = await reloaded(HARD_B, restart, [[2], [3]]);
    expect(reloads(root)).toEqual([
      { config: "2", entry: "2", n: '{"n":6,"m":0}' },
      { config: "3", entry: "3", n: '{"n":7,"m":0}' },
    ]);
  }
});

it.runIf(__GWEN_DEV__)("reload after throw", { timeout: TIMEOUT }, async () => {
  for (const restart of MODES) {
    for (const row of [HARD_B, PLAIN_B]) {
      const root = await reloaded(row, restart, [[2, { ...row.b, top: BLOW }], [3]]);
      expect(reloads(root).at(-1)).toMatchObject({ config: "3", entry: "3" });
    }
  }
});

it.runIf(__GWEN_DEV__)("reload commonjs", { timeout: TIMEOUT }, async () => {
  // An `import` of `dep` would leave it in the loader of Node, which runs a file once whatever
  // jiti removes. A `require` after an enum, which stops Node, leaves it to jiti alone.
  const row: Row = { name: "cjs", listed: "b", b: { hard: "enum", top: 'require("dep");' } };
  const source = 'require("node:fs").appendFileSync(process.env.LOG, "EVAL dep 1\\n");\n';
  for (const restart of MODES) {
    const config = { hard: restart === "config-file" };
    const root = game({ b: row.b }, { listed: ["b"], scene: ["b"], config: { ...config, n: 5 } });
    const dep = join(root, "../pkg/b/node_modules/dep");
    write(
      join(dep, "package.json"),
      '{ "name": "dep", "version": "1.0.0", "main": "./index.cjs" }',
    );
    write(join(dep, "index.cjs"), source);
    await run(root, { run: "dev", restart, steps: [step(row, 2, config)] });
    expect(reloads(root)[0]).toMatchObject({ config: "2", entry: "2" });
    expect(evals(root, "dep")).toBe(1);
  }
});
