/**
 * Node keeps what it read for the life of the process: a reload of `gwen.config.ts` does not read it
 * again, and `gwen dev` says which saved file needs a restart. Each test runs real Vite dev servers
 * on game folders in a plain Node process, and reads their loggers.
 */

import { afterEach, expect, it } from "vitest";
import {
  configSource,
  game,
  kitSource,
  removeGames,
  RESTARTS,
  run,
  type Config,
  type Game,
  type Kit,
  type Restart,
  type Seen,
  type Step,
} from "./fixtures/restart-line/game.js";

const TIMEOUT = 60_000;

afterEach(removeGames);

/** The line of a reload for the files `names`, each from the folder of the game. */
const line = (...names: readonly string[]): string =>
  `[gwen-vite] ${names.join(", ")} changed: restart \`gwen dev\` to read ${names.length > 1 ? "them" : "it"}.`;

const texts = (seen: readonly Seen[]): string[][] =>
  seen.map((load) => load.said.map((said) => said.text));

/** `a` is listed, its entry is read by Node, and it brings `names`. */
const bringing = (names: readonly string[], more: Kit = {}): Kit => ({
  js: true,
  brings: names,
  ...more,
});

/** A new `gwen()` reads again only a config that Node cannot read. */
const listing = (restart: Restart, listed: readonly string[], head = ""): Config => ({
  listed,
  head,
  hard: restart === "config-file",
});

/** Saves `files`, then the config, and restarts. */
const saved = (built: Game, ...files: readonly string[]): Step[] => [
  { save: [...files, built.config] },
  { restart: true },
];

const B = "../pkg/b/module.ts";
const C = "../pkg/c/module.ts";

// Each test starts a Node process, in the `dev` project only
it.runIf(__GWEN_DEV__)("brought kit", { timeout: TIMEOUT }, async () => {
  const steps: Step[] = [];
  for (const restart of RESTARTS) {
    for (const hard of [undefined, "enum", "noext"] as const) {
      const kits = { a: bringing(["c"]), c: hard === undefined ? {} : { hard } };
      const built = game(kits, listing(restart, ["a"]));
      steps.push({ open: built.root, restart }, ...saved(built, built.entry("c")));
    }
  }

  expect(texts(await run(steps))).toEqual(
    Array(6)
      .fill([[], [line(C)]])
      .flat(),
  );
});

it.runIf(__GWEN_DEV__)("optional kit and js import", { timeout: TIMEOUT }, async () => {
  const a: Kit = {
    js: true,
    needs: ["b"],
    head: 'import { optionalModule } from "@gwenjs/kit/module";\n',
    modules:
      'modules: () => ({ b: optionalModule(async () => (await import("b/module")).default, { package: "b" }) }),',
  };
  const steps: Step[] = [];
  for (const restart of RESTARTS) {
    const head = 'import { t } from "./extra.js";\nvoid t;\n';
    const built = game({ a, b: {} }, listing(restart, ["a"], head), {
      "extra.js": "export const t = 2;\n",
    });
    steps.push(
      { open: built.root, restart },
      ...saved(built, built.entry("b")),
      ...saved(built, built.at("extra.js")),
    );
  }

  const each = [[], [line(B)], [line("extra.js")]];
  expect(texts(await run(steps))).toEqual([...each, ...each]);
});

it.runIf(__GWEN_DEV__)("listed js kit", { timeout: TIMEOUT }, async () => {
  const steps: Step[] = [];
  for (const restart of RESTARTS) {
    const config = listing(restart, ["b"]);
    const built = game({ b: { js: true } }, config);
    const broken = `${configSource(config)}export default (;\n`;
    steps.push(
      { open: built.root, restart },
      ...saved(built, built.entry("b")),
      { save: [built.entry("b")] },
      { write: { [built.config]: broken } },
      { restart: true },
    );
  }

  const seen = await run(steps);

  const said = line("../pkg/b/module.js");
  const each = [[], [said], [said]];
  expect(texts(seen)).toEqual([...each, ...each]);
  expect(seen.map((load) => load.refused)).toEqual([false, false, true, false, false, true]);
});

it.runIf(__GWEN_DEV__)("once per change", { timeout: TIMEOUT }, async () => {
  const steps: Step[] = [];
  for (const restart of RESTARTS) {
    const built = game({ a: bringing(["c"]), c: {} }, listing(restart, ["a"]));
    steps.push(
      { open: built.root, restart },
      ...saved(built, built.entry("c")),
      { restart: true },
      ...saved(built),
      ...saved(built, built.entry("c")),
    );
  }

  const each = [[], [line(C)], [], [], [line(C)]];
  expect(texts(await run(steps))).toEqual([...each, ...each]);
});

it.runIf(__GWEN_DEV__)("files read again", { timeout: TIMEOUT }, async () => {
  // `a` reads `data.js` with a new query at each load; `p` is installed, `c` is linked.
  const a = bringing(["c"], {
    head: 'import p from "p/module";\n',
    modules: "modules: () => ({ c: c(), p: p() }),",
    setup: 'await import("./data.js?" + Date.now() + Math.random());',
    files: {
      "data.js": "export const d = 1;\n",
      "node_modules/p/package.json": JSON.stringify({
        name: "p",
        type: "module",
        exports: { "./module": "./module.js" },
      }),
      "node_modules/p/module.js": kitSource("p"),
    },
  });
  const steps: Step[] = [];
  for (const restart of RESTARTS) {
    const head = 'import { s } from "./settings.ts";\nvoid s;\n';
    const built = game({ a, b: {}, c: {} }, listing(restart, ["a", "b"], head), {
      "settings.ts": "export const s = 1;\n",
    });
    const read = [built.entry("b"), built.at("settings.ts"), built.of("a", "data.js")];
    const installed = built.of("a", "node_modules/p/module.js");
    steps.push(
      { open: built.root, restart },
      ...saved(built, ...read, installed, built.entry("c")),
    );
  }

  expect(texts(await run(steps))).toEqual([[], [line(C)], [], [line(C)]]);
});

it.runIf(__GWEN_DEV__)("five files", { timeout: TIMEOUT }, async () => {
  const names = ["c1", "c2", "c3", "c4", "c5"];
  const kits = Object.fromEntries(names.map((name): [string, Kit] => [name, {}]));
  const built = game({ a: bringing(names), ...kits }, { listed: ["a"] });
  const [c1, c2, c3] = names.map((name) => `../pkg/${name}/module.ts`);
  const files = names.map(built.entry);

  const seen = await run([
    { open: built.root, restart: "fresh" },
    ...saved(built, ...files.slice(0, 3)),
    ...saved(built, ...files),
  ]);

  expect(texts(seen)).toEqual([
    [],
    [line(`${c1}`, `${c2}`, `${c3}`)],
    [`[gwen-vite] ${c1}, ${c2}, ${c3} and 2 more changed: restart \`gwen dev\` to read them.`],
  ]);
});

it.runIf(__GWEN_DEV__)("removed file", { timeout: TIMEOUT }, async () => {
  const built = game({ a: bringing(["c", "d"]), c: {}, d: {} }, { listed: ["a"] });

  const seen = await run([
    { open: built.root, restart: "fresh" },
    { remove: [built.entry("c")] },
    ...saved(built, built.entry("d")),
    // A rebuild writes it again: Node does not hold what it holds now.
    { write: { [built.entry("c")]: `${kitSource("c")}//\n` } },
    ...saved(built),
  ]);

  expect(texts(seen)).toEqual([[], [line("../pkg/d/module.ts")], [line(C)]]);
  expect(seen.map((load) => load.refused)).toEqual([false, false, false]);
});

it.runIf(__GWEN_DEV__)("failed reload", { timeout: TIMEOUT }, async () => {
  const kits = { a: bringing(["c"]), c: {}, t: {} };
  const thrown = kitSource("t", { setup: 'throw new Error("t blew");' });
  const steps: Step[] = [];
  for (const restart of RESTARTS) {
    const config = listing(restart, ["a", "t"]);
    // A `setup` that throws: the reload read `t` again, not `c`.
    const threw = game(kits, config);
    steps.push(
      { open: threw.root, restart },
      { write: { [threw.entry("t")]: thrown } },
      ...saved(threw, threw.entry("c")),
    );
    // A config that does not parse: the reload read neither.
    const refused = game(kits, config);
    steps.push(
      { open: refused.root, restart },
      { save: [refused.entry("c"), refused.entry("t")] },
      { write: { [refused.config]: `${configSource(config)}export default (;\n` } },
      { restart: true },
    );
    // The extender of a brought kit throws, once the load itself passed.
    const extend = `gwen.extendViteConfig(() => {
      if (existsSync(new URL("./blow", import.meta.url))) throw new Error("c blew");
      return {};
    });`;
    const head = 'import { existsSync } from "node:fs";\n';
    const extended = game({ ...kits, c: { head, setup: extend } }, config);
    steps.push(
      { open: extended.root, restart },
      { write: { [extended.of("c", "blow")]: "" } },
      ...saved(extended, extended.entry("c")),
    );
  }

  // A new `gwen()` takes the config that Node holds, and `t` throws on what it finds.
  const blown = game(
    {
      ...kits,
      t: {
        head: 'import { existsSync } from "node:fs";\n',
        setup: 'if (existsSync(new URL("./blow", import.meta.url))) throw new Error("t blew");',
      },
    },
    { listed: ["a", "t"] },
  );
  steps.push(
    { open: blown.root, restart: "config-file" },
    { write: { [blown.of("t", "blow")]: "" } },
    ...saved(blown, blown.entry("c")),
  );

  const seen = await run(steps);

  const both = line(C, "../pkg/t/module.ts");
  const byRestart = [[], [line(C)], [], [both], [], [line(C)]];
  expect(texts(seen)).toEqual([...byRestart, ...byRestart, [], [line(C)]]);
  expect(seen.map((load) => load.refused)).toEqual(Array(7).fill([false, true]).flat());
  // The server that keeps running says it: each refused `config-file` restart makes a logger that
  // no server keeps.
  expect([1, 3, 5, 7, 9, 11, 13].map((at) => seen[at]?.said[0]?.logger)).toEqual([
    1, 2, 3, 4, 6, 8, 10,
  ]);
});

it.runIf(__GWEN_DEV__)("first load and build", { timeout: TIMEOUT }, async () => {
  const kits = { a: bringing(["c"]), c: {} };
  const built = game(kits, { listed: ["a"] });
  const served = game(kits, { listed: ["a"] });

  const seen = await run([
    { build: built.root },
    { save: [built.entry("c")] },
    { build: built.root },
    { open: built.root, restart: "fresh" },
    { restart: true },
    { open: served.root, restart: "fresh" },
    { close: true },
    { save: [served.entry("c")] },
    { build: served.root },
    // A dev server of this process already loaded this game: its load is a reload.
    { open: served.root, restart: "fresh" },
  ]);

  expect(texts(seen)).toEqual([[], [], [], [line(C)], [], [], [line(C)]]);
});

it.runIf(__GWEN_DEV__)("import in setup", { timeout: TIMEOUT }, async () => {
  const a: Kit = {
    js: true,
    setup: 'await import("./data.ts");',
    files: { "data.ts": "export const d: number = 1;\n" },
  };
  const steps: Step[] = [];
  for (const restart of RESTARTS) {
    const built = game({ a }, listing(restart, ["a"]));
    steps.push({ open: built.root, restart }, ...saved(built, built.of("a", "data.ts")));
  }

  const each = [[], [line("../pkg/a/data.ts")]];
  expect(texts(await run(steps))).toEqual([...each, ...each]);
});

it.runIf(__GWEN_DEV__)("old node", { timeout: TIMEOUT }, async () => {
  // Once: `a` asks for `only.cjs` and never loads it, and its `require` of `thrown.cjs` fails.
  // Node holds neither. It holds `used.cjs`, which it loads.
  const a = bringing(["c"], {
    head: 'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\n',
    setup: `require("./used.cjs");
      if (globalThis.asked) return;
      globalThis.asked = require.resolve("./only.cjs");
      try { require("./thrown.cjs"); } catch {}`,
    files: {
      "only.cjs": "exports.n = 1;\n",
      "thrown.cjs": 'throw new Error("thrown");\n',
      "used.cjs": "exports.n = 1;\n",
    },
  });
  const built = game({ a, c: {} }, { listed: ["a"] });
  const later = configSource({ listed: ["a"], head: 'import "./later.ts";\n' });

  const seen = await run(
    [
      { open: built.root, restart: "fresh" },
      ...saved(
        built,
        built.entry("c"),
        ...["only.cjs", "thrown.cjs", "used.cjs"].map((file) => built.of("a", file)),
      ),
      // jiti reads `later.ts`, Node never does.
      { write: { [built.at("later.ts")]: "export default 1;\n", [built.config]: later } },
      { restart: true },
      { write: { [built.config]: configSource({ listed: ["a"] }) } },
      { save: [built.at("later.ts")] },
      { restart: true },
    ],
    true,
  );

  expect(texts(seen)).toEqual([[], [line("../pkg/a/used.cjs", C)], [], []]);
});

it.runIf(__GWEN_DEV__)("plain config new gwen", { timeout: TIMEOUT }, async () => {
  const built = game({ b: {} }, { listed: ["b"] });

  const seen = await run([
    { open: built.root, restart: "config-file" },
    ...saved(built, built.entry("b")),
  ]);

  expect(texts(seen)).toEqual([[], [line(B, "gwen.config.ts")]]);
});
