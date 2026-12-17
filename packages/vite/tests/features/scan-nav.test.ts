// gwen:features — scan part 2: the scene navigator as a value, `holdSimulation` by name, doubts.
import { describe, expect, it } from "vitest";
import { featureUsesIn } from "../../src/features/scan.js";

const SCENE = `import { useScenes } from "@gwenjs/core/scene";\n`;

/** The `[feature, doubt]` pairs of the two flags this part follows, one per pair, sorted. */
const usesOf = (code: string): [string, boolean][] => {
  const pairs = new Map<string, [string, boolean]>();
  for (const use of featureUsesIn(code, "src/x.ts")) {
    if (use.feature !== "sceneHistory" && use.feature !== "simulationHold") continue;
    pairs.set(`${use.feature}:${String(use.doubt)}`, [use.feature, use.doubt]);
  }
  return [...pairs.values()].sort();
};

const SURE: [string, boolean][] = [["sceneHistory", false]];
const DOUBT: [string, boolean][] = [["sceneHistory", true]];

describe("gwen:features scan — the scene navigator", () => {
  it("M1 M1b M1c three sources of one navigator", () => {
    const chain = `export function open(engine) { return engine.inject("scenes").push("house"); }`;
    const variable = `export const f = (engine) => { const nav = engine.inject("scenes"); nav.push(); };`;
    const service = `import { useService } from "@gwenjs/core/system"; export const go = () => useService("scenes").back();`;
    expect(usesOf(chain)).toEqual(SURE);
    expect(usesOf(variable)).toEqual(SURE);
    expect(usesOf(service)).toEqual(SURE);
  });

  it("M1d tryInject and sceneRuntimeOf are sources, one module each", () => {
    const tryInject = `export const go = (engine) => engine.tryInject("scenes")?.push("Shop");`;
    const runtime = `import { sceneRuntimeOf } from "@gwenjs/core/scene"; export const go = (engine) => sceneRuntimeOf(engine).push("Shop");`;
    expect(usesOf(tryInject)).toEqual(SURE);
    expect(usesOf(runtime)).toEqual(SURE);
  });

  it("M1e an aliased or destructured source is followed, or a doubt", () => {
    const SYSTEM = `import { useService as svc } from "@gwenjs/core/system";\n`;
    const forms: Readonly<Record<string, string>> = {
      importAlias: `${SYSTEM}export const go = () => svc("scenes").push("x");`,
      memberDestructured: `export const go = (sys) => { const { useService: u } = sys; return u("scenes").push(1); };`,
      injectDestructured: `export const go = (engine) => { const { inject } = engine; return inject("scenes").push("x"); };`,
      tryInjectDestructured: `export const go = (engine) => { const { tryInject } = engine; return tryInject("scenes")?.back(); };`,
      variableAlias: `export const go = (engine) => { const find = engine.inject; return find("scenes").push("x"); };`,
    };
    const found: Record<string, [string, boolean][]> = {};
    for (const [id, code] of Object.entries(forms)) found[id] = usesOf(code);
    expect(found).toEqual({
      importAlias: SURE,
      memberDestructured: SURE,
      injectDestructured: SURE,
      tryInjectDestructured: SURE,
      variableAlias: SURE,
    });
    expect(usesOf(`${SYSTEM}export const go = (key) => svc(key);`)).toEqual(DOUBT);
    expect(usesOf(`${SYSTEM}export const go = () => svc("audio").push(1);`)).toEqual([]);
  });

  it("M3 M6 M7 A7b A2 A5 readable forms of push and back", () => {
    const forms: Readonly<Record<string, string>> = {
      M3: `${SCENE}const { push, back } = useScenes(); void push("Shop"); void back();`,
      M6: `${SCENE}const scenes = useScenes(); void scenes?.push?.("Shop");`,
      M7: `${SCENE}const scenes = useScenes(); void scenes["push"]("Shop");`,
      A7b: `${SCENE}const scenes = useScenes(); const go = scenes.push; void go("Shop");`,
      A2: `import * as gwen from "@gwenjs/core/scene"; void gwen["useScenes"]()["back"]();`,
      A5: `export async function go() { const { useScenes: nav } = await import("@gwenjs/core/scene"); const { push } = nav(); return push("Shop"); }`,
    };
    const found: Record<string, [string, boolean][]> = {};
    for (const [id, code] of Object.entries(forms)) found[id] = usesOf(code);
    expect(found).toEqual({ M3: SURE, M6: SURE, M7: SURE, A7b: SURE, A2: SURE, A5: SURE });
  });

  it("M2 A3 A9 A10 a navigator that leaves the module is a doubt", () => {
    const forms: Readonly<Record<string, string>> = {
      M2: `${SCENE}import { open } from "./nav"; const scenes = useScenes(); open(scenes);`,
      A3: `${SCENE}export { useScenes as navigator };`,
      A3b: `export { useScenes as navigator } from "@gwenjs/core/scene";`,
      A9: `${SCENE}export class Menu { scenes = useScenes(); open() { return this.scenes.push("Shop"); } }`,
      A10: `export function service(engine, key) { return engine.inject(key); }`,
      exportedBinding: `${SCENE}const nav = useScenes(); export { nav };`,
      exportedConst: `${SCENE}export const nav = useScenes();`,
      exportedLet: `${SCENE}export let nav = useScenes();`,
      exportedInject: `export const nav = engine.inject("scenes");`,
      exportedAliasBinding: `${SCENE}const us = useScenes; export { us as nav };`,
      exportedAliasDeclaration: `${SCENE}export const us = useScenes;`,
    };
    const found: Record<string, [string, boolean][]> = {};
    for (const [id, code] of Object.entries(forms)) found[id] = usesOf(code);
    expect(found).toEqual({
      M2: DOUBT,
      A3: DOUBT,
      A3b: DOUBT,
      A9: DOUBT,
      A10: DOUBT,
      exportedBinding: DOUBT,
      exportedConst: DOUBT,
      exportedLet: DOUBT,
      exportedInject: DOUBT,
      exportedAliasBinding: DOUBT,
      exportedAliasDeclaration: DOUBT,
    });
  });

  it("M2b spread, bracket with a value, array and return are doubts", () => {
    const forms: Readonly<Record<string, string>> = {
      objectSpread: `${SCENE}const scenes = useScenes(); export const copy = { ...scenes };`,
      arraySpread: `${SCENE}const scenes = useScenes(); export const copy = [...scenes];`,
      bracketValue: `${SCENE}const scenes = useScenes(); export const go = (k) => scenes[k]();`,
      array: `${SCENE}export const all = [useScenes()];`,
      returned: `${SCENE}export function get() { return useScenes(); }`,
    };
    const found: Record<string, [string, boolean][]> = {};
    for (const [id, code] of Object.entries(forms)) found[id] = usesOf(code);
    expect(found).toEqual({
      objectSpread: DOUBT,
      arraySpread: DOUBT,
      bracketValue: DOUBT,
      array: DOUBT,
      returned: DOUBT,
    });
  });

  it("E3 P2 replace and list.push turn nothing on, push beside them does", () => {
    const quiet = `${SCENE}const scenes = useScenes(); void scenes.replace("Game"); void scenes.close(); void scenes.current; if (scenes === other) void typeof scenes;`;
    expect(usesOf(quiet)).toEqual([]);
    expect(usesOf(`${quiet} void scenes.push("Shop");`)).toEqual(SURE);
    const list = `${SCENE}const scenes = useScenes(); const list: number[] = []; list.push(1); void scenes.replace("Game");`;
    expect(usesOf(list)).toEqual([]);
    expect(usesOf(`${list} void scenes.back();`)).toEqual(SURE);
  });

  it("E9 a literal key other than scenes is not a navigator", () => {
    const other = `export const go = (engine) => { engine.inject("audio").push(1); return useService("audio").back(); };`;
    expect(usesOf(other)).toEqual([]);
    const beside = `${other} export const open = (engine) => engine.inject("scenes").push("Shop");`;
    expect(usesOf(beside)).toEqual(SURE);
  });
});

describe("gwen:features scan — holdSimulation", () => {
  it("M9a M9b A4 holdSimulation by name, not inside a type", () => {
    const hold: [string, boolean][] = [["simulationHold", false]];
    const forms: Readonly<Record<string, string>> = {
      M9a: `export function freeze(time) { return time["holdSimulation"]("menu"); }`,
      M9b: `export function freeze(engine) { const hold = engine.time.holdSimulation; return hold("menu"); }`,
      A4: `export function freeze(engine) { const { holdSimulation: hold } = engine.time; return hold("menu"); }`,
    };
    const found: Record<string, [string, boolean][]> = {};
    for (const [id, code] of Object.entries(forms)) found[id] = usesOf(code);
    expect(found).toEqual({ M9a: hold, M9b: hold, A4: hold });
    const types = `type T = { holdSimulation: 1 }; interface Time { holdSimulation(): void }`;
    expect(usesOf(types)).toEqual([]);
    expect(usesOf(`${types} export const f = (time) => time.holdSimulation("menu");`)).toEqual(
      hold,
    );
  });
});

describe("gwen:features scan — sure and doubtful uses", () => {
  it("E8 one sure use and one doubt in two modules", () => {
    const sure = `${SCENE}export const go = () => useScenes().push("Shop");`;
    const doubtful = `${SCENE}export const all = () => [useScenes()];`;
    expect([usesOf(sure), usesOf(doubtful)]).toEqual([SURE, DOUBT]);
  });
});
