// gwen:features — rules a module declares. A rule follows one export of one package: the same
// word on another function, or in a plain object, is not a use.
import { describe, expect, it } from "vitest";
import { declaredUses, ruleMayMatch } from "../../src/features/declared.js";
import type { DeclaredRule } from "../../src/features/names.js";
import { parseModule } from "../../src/pipeline/parse.js";
import { ALL_RULES, ASSETS_RULES, CAMERA_RULES } from "./module-rules-data.js";

const usesOf = (code: string, rules: readonly DeclaredRule[] = ALL_RULES) =>
  declaredUses(parseModule("src/x.ts", code).program, rules);
const featuresOf = (code: string): string[] => [...new Set(usesOf(code).map((use) => use.feature))];
const doubtsOf = (code: string): [string, boolean][] =>
  usesOf(code).map((use) => [use.feature, use.doubt]);
const lineOf = (code: string, at: number): number => code.slice(0, at).split("\n").length;

const AUDIO = `import { playSound } from "@gwenjs/audio";\n`;
const CAMERA = `import { useCamera } from "@gwenjs/camera2d";\n`;

describe("gwen:features — rules declared by a module", () => {
  it("D1 an option of the declared call turns the feature on; the call without it does not", () => {
    expect(featuresOf(`${AUDIO}playSound(hit, { bus: "sfx", followTimeScale: true });`)).toEqual([
      "audioTimeScale",
    ]);
    expect(featuresOf(`${AUDIO}playSound(hit, { bus: "sfx" });`)).toEqual([]);
    expect(featuresOf(`${AUDIO}playSound(hit);`)).toEqual([]);
    expect(usesOf(`${AUDIO}playSound(hit, { bus: "sfx", followTimeScale: true });`)).toHaveLength(
      1,
    );
  });

  it("D2 the option is found at any depth of the argument", () => {
    const code = `import { AudioPlugin } from "@gwenjs/audio"; AudioPlugin({ buses: { slow: { followTimeScale: true } } });`;
    expect(featuresOf(code)).toEqual(["audioTimeScale"]);
  });

  it("D3 a rule with a value: that literal counts, another literal does not", () => {
    expect(featuresOf(`${CAMERA}useCamera({ clock: "real" });`)).toEqual(["cameraRealClock"]);
    expect(featuresOf(`${CAMERA}useCamera({ clock: "simulation" });`)).toEqual([]);
  });

  it("a rule value is compared with a constant number", () => {
    const sure = (value: number, written: string): [string, boolean][] => {
      const rule: DeclaredRule = {
        feature: "offset",
        module: "@gwenjs/camera2d",
        packages: [],
        rule: { call: "useCamera", from: "@gwenjs/camera2d", option: "x", value },
      };
      return usesOf(`${CAMERA}useCamera({ x: ${written} });`, [rule]).map((use) => [
        written,
        use.doubt,
      ]);
    };
    const equal: [number, string][] = [
      [-500, "-500"],
      [-500, "-(500)"],
      [-500, "(-500)"],
      [-500, "-1000 / 2"],
      [-500, "500 - 1000"],
      [5, "+5"],
      [5, "2 + 3"],
      [80, "2 * 40"],
      [80, "(30 + 10) * 2"],
      [0, "-0"],
    ];
    for (const [value, written] of equal) {
      expect(sure(value, written)).toEqual([[written, false]]);
    }
    const other: [number, string][] = [
      [-500, "-501"],
      [-500, "+500"],
      [5, "-5"],
      [80, "2 * 41"],
      [80, "80 / 0"],
      [0, "1 - 2"],
    ];
    for (const [value, written] of other) expect(sure(value, written)).toEqual([]);
    for (const written of ["-speed", "2 * size", '-"5"', '"4" + 1', "2 ** 3"]) {
      expect(sure(-500, written)).toEqual([[written, true]]);
    }
  });

  it("arithmetic beside the option is no doubt", () => {
    for (const beside of [
      "at: [-500, 279]",
      "at: [(-500), 279]",
      "x: -speed",
      "x: (-speed)",
      "x: +speed",
      "x: a + b",
      "x: a - b",
      "x: a * 2",
      "x: a / 2",
      "x: 2 * 40",
    ]) {
      expect([beside, doubtsOf(`${AUDIO}playSound(hit, { ${beside} });`)]).toEqual([beside, []]);
    }
    for (const beside of ["x: speed()", "x: (speed())", "x: speed", "x: a.b", "at: [-500, y]"]) {
      expect([beside, doubtsOf(`${AUDIO}playSound(hit, { ${beside} });`)]).toEqual([
        beside,
        [["audioTimeScale", true]],
      ]);
    }
  });

  it("D4 an import rule, any use of the export, alias and namespace included", () => {
    const plain = `import { setCameraClock } from "@gwenjs/camera2d"; setCameraClock(camera, "real");`;
    expect(featuresOf(plain)).toEqual(["cameraRealClock"]);
    const alias = `import { setCameraClock as clock } from "@gwenjs/camera2d"; clock(c, "real");`;
    expect(featuresOf(alias)).toEqual(["cameraRealClock"]);
    const namespace = `import * as cam from "@gwenjs/camera2d"; cam.setCameraClock(c, "real");`;
    expect(featuresOf(namespace)).toEqual(["cameraRealClock"]);
  });

  it("D5 a module rule can turn an engine feature on: useAsset needs the scene preload", () => {
    const code = `import { useAsset } from "@gwenjs/assets";\nexport const hero = () => useAsset(heroTexture);`;
    const uses = usesOf(code);
    expect(uses.map((use) => [use.feature, lineOf(code, use.at), use.what, use.doubt])).toEqual([
      ["scenePreload", 1, "`useAsset()` (@gwenjs/assets)", false],
      ["scenePreload", 2, "`useAsset()` (@gwenjs/assets)", false],
    ]);
  });

  it("D6 the same word elsewhere is not a use: another function, a plain object, another package", () => {
    const sameWord = `${AUDIO}const options = { followTimeScale: true }; configure({ followTimeScale: true }); playSound(hit);`;
    expect(featuresOf(sameWord)).toEqual([]);
    const otherCall = `${CAMERA}drawClock({ clock: "real" }); export const style = { clock: "real" };`;
    expect(featuresOf(otherCall)).toEqual([]);
    const otherPackage = `import { useCamera } from "three-helpers"; useCamera({ clock: "real" });`;
    expect(featuresOf(otherPackage)).toEqual([]);
    const relative = `import { useAsset } from "./my-assets"; useAsset(x);`;
    expect(featuresOf(relative)).toEqual([]);
  });

  it("D7 what the scan cannot read is a doubt: the feature is on", () => {
    expect(doubtsOf(`${AUDIO}playSound(hit, options);`)).toEqual([["audioTimeScale", true]]);
    expect(doubtsOf(`${AUDIO}playSound(hit, { ...shared });`)).toEqual([["audioTimeScale", true]]);
    expect(doubtsOf(`${AUDIO}playSound(hit, { [key]: true });`)).toEqual([
      ["audioTimeScale", true],
    ]);
    // The option is searched at any depth: a variable or a call below a key can hold it.
    expect(
      doubtsOf(`import { AudioPlugin } from "@gwenjs/audio"; AudioPlugin({ buses: shared });`),
    ).toEqual([["audioTimeScale", true]]);
    expect(
      doubtsOf(`import { AudioPlugin } from "@gwenjs/audio"; AudioPlugin({ buses: makeBuses() });`),
    ).toEqual([["audioTimeScale", true]]);
    expect(doubtsOf(`${AUDIO}playSound(...args);`)).toEqual([["audioTimeScale", true]]);
    expect(doubtsOf(`${CAMERA}useCamera({ clock: mode });`)).toEqual([["cameraRealClock", true]]);
    expect(doubtsOf(`${AUDIO}export const play = playSound;`)).toEqual([["audioTimeScale", true]]);
    expect(doubtsOf(`export { playSound } from "@gwenjs/audio";`)).toEqual([
      ["audioTimeScale", true],
    ]);
    expect(doubtsOf(`export const load = () => import("@gwenjs/assets");`)).toEqual([
      ["scenePreload", true],
    ]);
  });

  it("D8 an auto-imported name needs no import", () => {
    expect(featuresOf(`export const hero = () => useAsset(heroTexture);`)).toEqual([
      "scenePreload",
    ]);
    expect(featuresOf(`useCamera({ clock: "real" });`)).toEqual(["cameraRealClock"]);
  });

  it("D9 a comment, a string and a type are not a use", () => {
    const code = `// useAsset(x)\nexport const doc = "useCamera({ clock: 'real' })"; interface O { useAsset: 1 }`;
    expect(featuresOf(code)).toEqual([]);
    // A type assertion is a type node that holds an expression: the call under it is a use.
    expect(featuresOf(`${CAMERA}const c = <Cam>useCamera({ clock: "real" });`)).toEqual([
      "cameraRealClock",
    ]);
    expect(featuresOf(`const c = <Cam>useCamera({ clock: "real" });`)).toEqual(["cameraRealClock"]);
  });

  it("D10 an empty rule list means nothing, the same code with its rules is a use", () => {
    const code = `${CAMERA}useCamera({ clock: "real" });`;
    expect(featuresOf(code)).toEqual(["cameraRealClock"]);
    expect(usesOf(code, [])).toEqual([]);
  });

  it("ruleMayMatch is a cheap word test on the export and the package", () => {
    const [useCamera, setClock] = CAMERA_RULES.map((declared) => declared.rule);
    const [useAsset] = ASSETS_RULES.map((declared) => declared.rule);
    if (useCamera === undefined || setClock === undefined || useAsset === undefined) {
      throw new Error("module-rules-data.ts must hold the camera and assets rules");
    }
    expect(ruleMayMatch(`export const x = 1;`, useCamera)).toBe(false);
    expect(ruleMayMatch(`export const x = 1;`, useAsset)).toBe(false);
    expect(ruleMayMatch(`const y = useCamera();`, useCamera)).toBe(true);
    expect(ruleMayMatch(`import "@gwenjs/camera2d";`, setClock)).toBe(true);
    expect(ruleMayMatch(`const y = useCamera();`, useAsset)).toBe(false);
  });

  it("argument names the one argument to read; a spread before it is a doubt", () => {
    const base = { call: "playSound", from: "@gwenjs/audio", option: "followTimeScale" } as const;
    const at = (argument?: number): readonly DeclaredRule[] => [
      {
        feature: "audioTimeScale",
        module: "@gwenjs/audio",
        packages: [],
        rule: argument === undefined ? base : { ...base, argument },
      },
    ];
    const first = `${AUDIO}playSound({ followTimeScale: true });`;
    const second = `${AUDIO}playSound(hit, { followTimeScale: true });`;
    expect(usesOf(first, at(1))).toEqual([]);
    expect(usesOf(second, at(1))).toHaveLength(1);
    expect(usesOf(first, at(0))).toHaveLength(1);
    // Argument 0 is an index, not an absent one: the second argument is not read.
    const literalFirst = `${AUDIO}playSound("hit.ogg", { followTimeScale: true });`;
    expect(usesOf(literalFirst, at(0))).toEqual([]);
    expect(usesOf(literalFirst, at(undefined))).toHaveLength(1);
    const spreadBefore = `${AUDIO}playSound(...args, { followTimeScale: true });`;
    expect(usesOf(spreadBefore, at(1)).map((use) => use.doubt)).toEqual([true]);
    // A spread after the index leaves the read argument in place.
    const spreadAfter = `${AUDIO}playSound(hit, { followTimeScale: true }, ...rest);`;
    expect(usesOf(spreadAfter, at(1)).map((use) => use.doubt)).toEqual([false]);
  });

  const SERVICE: DeclaredRule = {
    feature: "physics3dMeshWorker",
    module: "@gwenjs/physics3d",
    packages: [],
    rule: { service: "physics3d" },
  };
  /** The doubt of each use the service rule finds. */
  const reachesOf = (code: string): boolean[] => usesOf(code, [SERVICE]).map((use) => use.doubt);

  it("service rule reaches", () => {
    const reaches = [
      `inject("physics3d");`,
      `engine.inject("physics3d");`,
      `engine?.tryInject("physics3d");`,
      `useService("physics3d" as const);`,
      `watchService(\`physics3d\`, (api) => api);`,
      `optionalService(engine, "physics3d");`,
      `kit.optionalService(engine, "physics3d" as const).current;`,
      `export const needs = ["renderer", "physics3d"];`,
      `defineSystem({ requires: { services: ["physics3d"] as const } }, () => {});`,
    ];
    for (const code of reaches) expect([code, reachesOf(code)]).toEqual([code, [true]]);
    const others = [
      `type Key = "physics3d"; const names: Array<"physics3d"> = [];`,
      `type Keys = ["physics3d"]; interface Slot { physics3d: Api }`,
      `// engine.inject("physics3d") and ["physics3d"]`,
      `export const slots = { physics3d: 1, "physics3d": 2 };`,
      `bridge.load({ variant: "physics3d" }); wasm.init("physics3d");`,
      `engine.inject("scenes"); useService("physics2d"); export const list = ["physics2d"];`,
      `optionalService(engine, "audio"); optionalService("physics3d", "audio");`,
    ];
    for (const code of others) expect([code, reachesOf(code)]).toEqual([code, []]);
  });

  it("service rule unreadable key", () => {
    const unreadable = [
      `inject(key);`,
      `engine.tryInject(keys.physics);`,
      `useService(\`phys\${suffix}\`);`,
      `watchService(keyOf(), (api) => api);`,
      `engine.inject(...args);`,
      `optionalService(engine, key);`,
      `kit.optionalService(engine, keyOf());`,
      `optionalService(...args);`,
      `optionalService(...args, "audio");`,
    ];
    for (const code of unreadable) {
      expect([code, ruleMayMatch(code, SERVICE.rule), reachesOf(code)]).toEqual([
        code,
        true,
        [true],
      ]);
    }
    expect(ruleMayMatch(`export const x = 1;`, SERVICE.rule)).toBe(false);
    // No key, another function, a name that only contains one of them.
    const none = `engine.inject(); optionalService(engine); wasm.init(key); map.get(key); reinject(key);`;
    expect(reachesOf(none)).toEqual([]);
  });

  it("service rule reads indirect calls", () => {
    const RENAMED = `import { useService as u } from "@gwenjs/core/system";\n`;
    const doubts = [
      `const get = engine.inject;`,
      `const get = engine.inject.bind(engine);`,
      `run(engine?.tryInject);`,
      `const { inject: get } = engine;`,
      `const { tryInject: get } = useEngine(); get("audio");`,
      `${RENAMED}u("physics3d");`,
      `${RENAMED}u(key);`,
      `${RENAMED}const get = u;`,
      `const get = useService;`,
      `register([useService]);`,
      `engine[m]("physics3d");`,
      `engine?.[keys.method]("physics3d" as const);`,
    ];
    for (const code of doubts) {
      expect([code, ruleMayMatch(code, SERVICE.rule), reachesOf(code)]).toEqual([
        code,
        true,
        [true],
      ]);
    }
    const none = [
      `engine[m]("audio");`,
      `engine[m](k);`,
      `handlers[event.type](event);`,
      `${RENAMED}u("audio");`,
      `const { inject } = engine; inject("audio");`,
      `const { useService } = system; useService("audio");`,
      `import { useService } from "@gwenjs/core/system"; useService("audio");`,
      `export { useService } from "@gwenjs/core/system";`,
      `export function useService(key) { return key; }`,
      `this.inject = provider;`,
    ];
    for (const code of none) expect([code, reachesOf(code)]).toEqual([code, []]);
  });

  it("service rule follows an alias to its import only", () => {
    const RENAMED = `import { useService as e } from "@gwenjs/core/system";\n`;
    // Minified code reuses the letter of an alias for params, locals and members.
    const none = [
      `function b(e) { return e + 1; }`,
      `function b(e) { return e(key); }`,
      `const b = ({ e }) => e(key);`,
      `function b() { e(key); const e = make(); }`,
      `function b() { e(key); function e() {} }`,
      `try { run(); } catch (e) { e(key); }`,
      `x.e(y);`,
      `e: for (;;) break e;`,
      `function b() { switch (x) { case 1: { let e = 1; e(key); } } }`,
    ];
    for (const code of none) expect([code, reachesOf(`${RENAMED}${code}`)]).toEqual([code, []]);
    const doubts = [
      `function b(x) { return e(x); }`,
      `function b(e) { return e; } e("physics3d");`,
      `function b(e) { return e; } run([e]);`,
      // The index opens no scope for these: the binding must not hide the import after them.
      `function f() { switch (x) { case 1: let e = 1; } return e("physics3d"); }`,
      `function f() { switch (x) { case 1: class e {} } return e("physics3d"); }`,
      `function f() { switch (x) { case 1: function e() {} } return e("physics3d"); }`,
      `namespace N { export const e = 1; } e("physics3d");`,
    ];
    for (const code of doubts) {
      expect([code, reachesOf(`${RENAMED}${code}`)]).toEqual([code, [true]]);
    }
  });

  it("import rule doubt", () => {
    const base = { import: "useMesh", from: "@gwenjs/physics3d" } as const;
    const at = (rule: DeclaredRule["rule"]): readonly DeclaredRule[] => [
      { feature: "physics3dMeshWorker", module: "@gwenjs/physics3d", packages: [], rule },
    ];
    const code = `import { useMesh } from "@gwenjs/physics3d"; useMesh();`;
    const doubtsOfRule = (rule: DeclaredRule["rule"]) =>
      usesOf(code, at(rule)).map((use) => use.doubt);
    // The import and the call are one use each.
    expect(doubtsOfRule({ ...base, doubt: true })).toEqual([true, true]);
    expect(doubtsOfRule(base)).toEqual([false, false]);
  });
});
