// gwen:features — real Vite builds. A `method` rule names a method and its option: the receiver is
// not proven, so each use is a quiet doubt.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Plugin } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GwenFeatureRule } from "@gwenjs/schema";
import { RESOLVED_ENTRY_ID } from "../../src/entry-gen.js";
import type { FeaturesOption } from "../../src/features/flags.js";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";
import { build } from "../isolated-server.js";

const TIMEOUT = 60_000;
const FEATURE = "cameraRealClock";
const FLAG = "__GWEN_CAMERA_REAL_CLOCK__";
/** A string only the code behind the flag holds. */
const MARKER = "REAL_CLOCK_CODE";
const RULE = { method: "shake", option: "clock", value: "real", argument: 1 } as const;
const REAL = `{ clock: "real" }`;

const entry = (module: string, uses: readonly GwenFeatureRule[]): ModuleFeatureInput => ({
  name: FEATURE,
  module,
  required: false,
  uses,
  with: [],
  packages: [],
});
/** The package that owns the flag, with no rule of its own. */
const OWNER: ModuleFeatureInput = { ...entry("@demo/camera", []), flag: FLAG };

let root = "";
let run = 0;
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};
const writePackage = (name: string, code: string): void => {
  write(`node_modules/${name}/package.json`, `{ "name": "${name}", "type": "module" }`);
  write(`node_modules/${name}/index.js`, code);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-method-rule-")));
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "engine/flags.js",
    [
      `export const report = () => (typeof ${FLAG} !== "undefined" ? ${FLAG} : true);`,
      `export const tick = () => {`,
      `  if (typeof ${FLAG} !== "undefined" ? ${FLAG} : true) return "${MARKER}";`,
      `};`,
      ``,
    ].join("\n"),
  );
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

interface Options {
  readonly rules?: readonly GwenFeatureRule[];
  readonly features?: FeaturesOption;
  readonly debug?: boolean;
  readonly plugins?: Plugin[];
}

interface Built {
  /** What the runtime reads. `undefined` when the build failed. */
  readonly on: unknown;
  readonly marked: boolean;
  readonly notes: string[];
  readonly warnings: string[];
  readonly failure: string;
}

/** Builds `main.js` with `body`. */
async function buildOf(body: string, options: Options = {}): Promise<Built> {
  const { rules = [RULE], features = {}, debug = false, plugins = [] } = options;
  write("main.js", `export { report, tick } from "./engine/flags.js";\n${body}\n`);
  run += 1;
  const outDir = path.join(root, `dist-${run}`);
  const notes: string[] = [];
  const warnings: string[] = [];
  const failure = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [
      ...plugins,
      gwenFeaturesPlugin(
        () => features,
        undefined,
        () => [OWNER, entry("@demo/viewer", rules)],
        undefined,
        undefined,
        () => debug,
      ),
    ],
    build: {
      outDir,
      minify: false,
      lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
      rollupOptions: {
        onLog(level, log) {
          if (!log.message.includes("[gwen:features]")) return;
          (level === "warn" ? warnings : notes).push(log.message);
        },
      },
    },
  }).then(
    () => "",
    (error: unknown) => String(error),
  );
  if (failure !== "") return { on: undefined, marked: false, notes, warnings, failure };
  const file = path.join(outDir, "out.js");
  const loaded: { report: () => unknown } = await import(pathToFileURL(file).href);
  const marked = fs.readFileSync(file, "utf8").includes(MARKER);
  return { on: loaded.report(), marked, notes, warnings, failure };
}

/** The value of the flag for each body, one build each. */
async function flagsOf(
  bodies: readonly string[],
  options: Options = {},
): Promise<Record<string, unknown>> {
  const seen: Record<string, unknown> = {};
  for (const body of bodies) {
    const built = await buildOf(body, options);
    seen[body] = built.failure === "" ? built.on : built.failure;
  }
  return seen;
}
const all = (bodies: readonly string[], value: boolean): Record<string, boolean> =>
  Object.fromEntries(bodies.map((body) => [body, value]));

const inCamera = (code: string): string =>
  `export const f = (camera, o, mode, key, args, make, noop, on, list) => { ${code} };`;

describe("gwen:features — a method rule in a build", { timeout: TIMEOUT }, () => {
  it("a far handle counts", async () => {
    write("src/handle.js", `export const camera = { shake: (i, o) => o };\n`);
    const bodies = [
      `import { camera } from "./src/handle.js";\nexport const f = () => camera.shake(1, ${REAL});`,
      `export const f = (camera) => camera.shake(1, ${REAL});`,
      `export const f = (actor) => actor.camera.shake(1, ${REAL});`,
      `export const f = (actor) => actor.camera?.shake(1, ${REAL});`,
    ];
    expect(await flagsOf(bodies)).toEqual(all(bodies, true));
    const sim = [`export const f = (actor) => actor.camera?.shake(1, { clock: "sim" });`];
    expect(await flagsOf(sim)).toEqual(all(sim, false));
  });

  it("every call form counts", async () => {
    const callees = ["camera.shake", "camera?.shake", "camera.shake?.", `camera["shake"]`];
    const options = [
      `1, ${REAL}`,
      "1, o",
      "1, make()",
      "1, { ...o }",
      `1, { [key]: "real" }`,
      "1, { clock: mode }",
      "1, { deep: [o] }",
    ];
    const bodies = [
      ...callees.map((callee) => inCamera(`${callee}(1, ${REAL});`)),
      ...options.map((args) => inCamera(`camera.shake(${args});`)),
      inCamera("camera.shake(...args);"),
    ];
    const seen: Record<string, unknown> = {};
    for (const body of bodies) {
      const { on, marked, notes, warnings } = await buildOf(body);
      seen[body] = { on, marked, notes, warnings };
    }
    const quiet = { on: true, marked: true, notes: [], warnings: [] };
    expect(seen).toEqual(Object.fromEntries(bodies.map((body) => [body, quiet])));
  });

  it("a method as a value counts", async () => {
    const bodies = [
      "const s = camera.shake; s(1);",
      "return camera.shake.bind(camera);",
      "camera.shake.call(camera, 1);",
      "camera.shake.apply(camera, list);",
      "on(camera.shake);",
      `on(camera["shake"]);`,
      "return camera.shake || noop;",
      "return o ?? camera?.shake;",
      "return o && camera.shake;",
      "return o ? camera.shake : noop;",
    ].map(inCamera);
    expect(await flagsOf(bodies)).toEqual(all(bodies, true));
    const read = [
      "if (camera.shake) noop();",
      "camera.shake && camera.shake(1);",
      "return camera.shake === noop;",
      "return camera.shake.length;",
      "camera.shake = noop;",
    ].map(inCamera);
    expect(await flagsOf(read)).toEqual(all(read, false));
  });

  it("a destructured method counts", async () => {
    const bodies = [
      inCamera("const { shake } = camera; shake(1, o);"),
      inCamera("const { shake: s } = camera; s(1, o);"),
      inCamera(`const { "shake": s } = camera; s(1, o);`),
      inCamera("const { shake = noop } = camera; shake(1, o);"),
      inCamera("const { shake: s = noop } = camera; s?.(1, o);"),
      inCamera("let shake; ({ shake } = camera); shake(1, o);"),
      inCamera("let s; ({ shake: s = noop } = camera); s(1, o);"),
      inCamera("const { eye: { shake } } = camera; shake(1, o);"),
      "export const f = ({ shake }, o) => shake(1, o);",
      "export function f({ shake: s = null }, o) { s(1, o); }",
    ];
    expect(await flagsOf(bodies)).toEqual(all(bodies, true));
  });

  it("a local binding reads its calls", async () => {
    const read = [
      inCamera(`const { shake } = camera; shake(1, { clock: "sim" });`),
      inCamera("const { shake } = camera; if (shake) shake(1);"),
      inCamera("const { shake = noop } = camera; shake(1);"),
      inCamera("let shake; ({ shake } = camera); shake(1);"),
      "export const f = ({ shake }) => shake(1);",
    ];
    expect(await flagsOf(read)).toEqual(all(read, false));
    const lost = [
      `export const { shake } = { shake: null };`,
      `const { shake } = { shake: null };\nexport { shake };`,
      `const { shake: s } = { shake: null };\nexport { s as quake };`,
      inCamera("let { shake } = camera; shake = noop; shake(1);"),
      inCamera("let { shake } = camera; [shake] = list; shake(1);"),
      inCamera("let { shake } = camera; ({ other: shake } = o); shake(1);"),
      inCamera("let shake; ({ shake } = camera); shake = noop; shake(1);"),
      inCamera("const { shake } = camera; on(shake);"),
      inCamera("const { shake } = camera; shake.call(camera, 1);"),
      inCamera("const { shake } = camera; return { shake };"),
      inCamera("const { shake: { call } } = camera; call(camera, 1);"),
    ];
    expect(await flagsOf(lost)).toEqual(all(lost, true));
  });

  it("an unread name is silent", async () => {
    const unread = "export const any = (handlers, type, e) => handlers[type](1, e);";
    const on = await buildOf(unread);
    expect({ on: on.on, notes: on.notes, warnings: on.warnings }).toEqual({
      on: true,
      notes: [],
      warnings: [],
    });
    const listed = await buildOf(unread, { debug: true });
    expect(listed.notes).toHaveLength(1);
    expect(listed.notes[0]).toContain("to stay safe: main.js:2");

    const features = { [FEATURE]: false };
    const off = await buildOf(unread, { features });
    expect([off.failure, off.on, off.notes, off.warnings]).toEqual(["", false, [], []]);
    const told = await buildOf(unread, { features, debug: true });
    expect([told.failure, told.on, told.warnings]).toEqual(["", false, []]);
    expect(told.notes).toHaveLength(1);
    expect(told.notes[0]).toContain(`"${FEATURE}" is false: main.js:2`);
    expect(told.notes[0]).not.toContain("stay safe");

    const call = `export const hit = (camera) => camera.shake(1, ${REAL});`;
    write("src/unread.js", `${unread}\n`);
    write("src/written.js", `${call}\n`);
    const places: Record<string, string> = {
      [`${unread} ${call}`]: "main.js:2",
      [`${unread}\n${call}`]: "main.js:3",
      [`export * from "./src/unread.js";\nexport * from "./src/written.js";`]: "src/written.js:1",
    };
    for (const [body, place] of Object.entries(places)) {
      const built = await buildOf(body, { features });
      expect(built.warnings, body).toHaveLength(1);
      expect(built.warnings[0], body).toContain(`At ${place}: \`clock: "real"\` on a \`shake()\``);
    }
  });

  it("nothing asked is off", async () => {
    const bodies = [
      "camera.shake();",
      "camera.shake(1);",
      `camera.shake(1, { clock: "sim" });`,
      "camera.shake(1, { decay: 2 });",
      "camera.shake(1, 2);",
      "camera.shake(1, `real`);",
      "camera.shake(1, () => o);",
      "camera.shake(o);",
      "if (camera.shake) noop();",
      "while (camera.shake) noop();",
      "return camera.shake > 2;",
      "return camera.shake * 2;",
      "camera.shake += 2;",
      "[camera.shake] = list;",
      "return { shake: 1 };",
      "function shake(i, opts) { return opts; } shake(1, o);",
      "class A { shake(a, b) { return b; } } return new A();",
      "return { shake(a, b) { return b; } };",
      "camera[0](1, o);",
    ].map(inCamera);
    const private_ = [
      "export class A { #m(a, b) { return b; } f(a, o) { return this.#m(a, o); } }",
      "export class A { #shake(a, b) { return b; } f(o) { return this.#shake(1, o); } }",
    ];
    write(
      "src/types.ts",
      [
        `export type Handle = { shake(i: number, o: { clock: "real" }): void };`,
        `export let held: Handle["shake"] | undefined;`,
        ``,
      ].join("\n"),
    );
    const typed = [`export * from "./src/types.ts";`];
    const off = [...bodies, ...private_, ...typed];
    expect(await flagsOf(off)).toEqual(all(off, false));
    const built = await buildOf(off[0] ?? "");
    expect(built.marked).toBe(false);
    const named = inCamera("camera[key](1, o);");
    expect((await buildOf(named)).marked).toBe(true);

    const bounds = "export const f = (camera, bounds) => camera.shake(1, { bounds });";
    const flat = { method: "shake", option: "clock", argument: 1 } as const;
    expect((await buildOf(bounds, { rules: [{ ...flat, topLevel: true }] })).on).toBe(false);
    expect((await buildOf(bounds, { rules: [flat] })).on).toBe(true);
  });

  it("the owners are not read", async () => {
    const code = `export const run = (x) => x.shake(1, ${REAL});\n`;
    const packages = ["@demo/viewer", "@demo/camera", "@gwenjs/core", "@demo/other"];
    const seen: Record<string, unknown> = {};
    for (const name of packages) {
      writePackage(name, code);
      seen[name] = (await buildOf(`export { run } from "${name}";`)).on;
    }
    const generated: Plugin = {
      name: "test:generated-entry",
      resolveId: (id) => (id === "virtual:entry" ? RESOLVED_ENTRY_ID : null),
      load: (id) => (id === RESOLVED_ENTRY_ID ? code : null),
    };
    const body = `export { run } from "virtual:entry";`;
    seen.entry = (await buildOf(body, { plugins: [generated] })).on;
    expect(seen).toEqual({
      "@demo/viewer": false,
      "@demo/camera": false,
      "@gwenjs/core": false,
      entry: false,
      "@demo/other": true,
    });
  });

  it("another object is quiet", async () => {
    const door = `export const knock = (door) => door.shake(1, ${REAL});`;
    const built = await buildOf(door);
    expect([built.on, built.notes, built.warnings]).toEqual([true, [], []]);
    const listed = await buildOf(door, { debug: true });
    expect(listed.notes).toHaveLength(1);
    expect(listed.notes[0]).toContain('main.js:2 may have `clock: "real"` on a `shake()` call');
  });

  it("a false feature warns", async () => {
    const features = { [FEATURE]: false };
    const built = await buildOf(`export const f = (camera) => camera.shake(1, ${REAL});`, {
      features,
    });
    expect([built.failure, built.on, built.marked]).toEqual(["", false, false]);
    expect(built.warnings).toHaveLength(1);
    expect(built.warnings[0]).toContain(`"${FEATURE}" is false`);
    expect(built.warnings[0]).toContain('At main.js:2: `clock: "real"` on a `shake()` call');
    // A sure use after a method doubt of the same line still fails
    writePackage("@demo/viewer", "export const freeze = () => 1;\n");
    const sure = await buildOf(
      [
        `import { freeze } from "@demo/viewer";`,
        `export const f = (camera) => { camera.shake(1, ${REAL}); freeze(); };`,
      ].join("\n"),
      { features, rules: [RULE, { import: "freeze", from: "@demo/viewer" }] },
    );
    expect(sure.failure).toContain("VITE:FEATURE_OFF");
  });
});
