/** `defineActor` with no prefab, compiled against the core sources: a runtime check sees no type. */
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const packageDir = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
const file = `${packageDir}/tests/types/__no-prefab.ts`;

/** Each line here compiles. */
const ACCEPTED = [
  'import type { SpawnPlace } from "../../src/actor/index.js";',
  'import { defineActor } from "../../src/actor/runtime/define-actor.js";',
  'import { definePrefab } from "../../src/actor/runtime/define-prefab.js";',
  'import type { PrefabDefinition } from "../../src/actor/runtime/define-prefab.js";',
  'import type { ActorDefinition } from "../../src/actor/runtime/types.js";',
  'import { useActor } from "../../src/actor/runtime/use-actor.js";',
  'import { defineComponent, Types } from "../../src/schema.js";',
  'import type { ComponentDef } from "../../src/system/runtime/define-system.js";',
  "type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;",
  "type Hp = { hp: number };",
  "type Api = { n: number };",
  "const place: SpawnPlace = { at: [1, 2] };",
  // Factory alone: the props and the api come from the factory.
  "const Bare = defineActor(() => ({ n: 1 }));",
  "export const bare: Same<typeof Bare, ActorDefinition<void, { n: number }>> = true;",
  'const Named = defineActor("Named", () => ({ n: 1 }), { deps: [Bare] });',
  "export const named: Same<typeof Named, ActorDefinition<void, { n: number }>> = true;",
  "const Propped = defineActor((props: Hp) => ({ n: props.hp }));",
  "export const propped: Same<typeof Propped, ActorDefinition<Hp, { n: number }>> = true;",
  'const ProppedNamed = defineActor("P", (props: Hp) => ({ n: props.hp }));',
  "export const proppedNamed: Same<typeof ProppedNamed, ActorDefinition<Hp, { n: number }>> = true;",
  // `<PublicAPI>` and `<Props, PublicAPI>`.
  "const One = defineActor<Api>(() => ({ n: 1 }));",
  "export const one: Same<typeof One, ActorDefinition<void, Api>> = true;",
  'const OneNamed = defineActor<Api>("O", () => ({ n: 1 }));',
  "export const oneNamed: Same<typeof OneNamed, ActorDefinition<void, Api>> = true;",
  "const Two = defineActor<Hp, Api>((props) => ({ n: props.hp }));",
  "export const two: Same<typeof Two, ActorDefinition<Hp, Api>> = true;",
  'const TwoNamed = defineActor<Hp, Api>("T", (props) => ({ n: props.hp }));',
  "export const twoNamed: Same<typeof TwoNamed, ActorDefinition<Hp, Api>> = true;",
  // No parameter: `spawn(place?)`, named or not.
  "export const spawns = (): void => {",
  "  useActor(Bare).spawn();",
  "  useActor(Bare).spawn(place);",
  "  useActor(Named).spawn();",
  "  useActor(Named).spawn(place);",
  "  useActor(Propped).spawn({ hp: 1 });",
  "  useActor(Propped).spawn({ hp: 1 }, place);",
  "};",
  // Calls with a prefab keep their types.
  'const Pos = defineComponent({ name: "NoPrefabTypePos", schema: { x: Types.f32 } });',
  "const Plain = definePrefab([Pos]);",
  "const Init = definePrefab([Pos], { init: (p: Hp, set) => set(Pos, { x: p.hp }) });",
  "const K1 = defineActor(Plain, () => ({ n: 1 }));",
  "export const k1: Same<typeof K1, ActorDefinition<void, { n: number }>> = true;",
  "const K2 = defineActor(Plain, (props: Hp) => ({ n: props.hp }));",
  "export const k2: Same<typeof K2, ActorDefinition<Hp, { n: number }>> = true;",
  'const K3 = defineActor("K3", Init, (props) => ({ n: props.hp }));',
  "export const k3: Same<typeof K3, ActorDefinition<Hp, { n: number }>> = true;",
  "const K4 = defineActor<Api>(Plain, () => ({ n: 1 }));",
  "export const k4: Same<typeof K4, ActorDefinition<void, Api>> = true;",
  "const K5 = defineActor<Hp, Api>(Plain, (props) => ({ n: props.hp }));",
  "export const k5: Same<typeof K5, ActorDefinition<Hp, Api>> = true;",
  // The named prefab form with props stays the last overload.
  "type Last = Parameters<typeof defineActor>;",
  "export const name: Same<Last[0], string> = true;",
  "export const prefab: Same<Last[1], PrefabDefinition<readonly ComponentDef[]>> = true;",
  "export const factory: Same<Last[2], (props: unknown) => unknown> = true;",
  'export const length: Same<Last["length"], 3 | 4> = true;',
];

/** Each line here is refused. */
const REFUSED = [
  "export const r1 = (): unknown => useActor(Bare).spawn({ hp: 1 });",
  "export const r2 = (): unknown => useActor(Named).spawn({ hp: 1 });",
  "export const r3 = (): unknown => useActor(Propped).spawn();",
  'export const r4 = (): unknown => useActor(Propped).spawn({ hp: "1" });',
  'export const r5 = defineActor<Hp, Api>(() => ({ n: "1" }));',
  "export const r6 = defineActor<Api>(() => ({}));",
  'export const r7 = defineActor<Api>("R", () => ({}));',
];

function refusedLines(snippet: readonly string[]): number[] {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    `${packageDir}/tsconfig.json`,
    { noEmit: true, composite: false, rootDir: packageDir },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  if (parsed === undefined) throw new Error("no tsconfig");
  const text = snippet.join("\n");
  const host = ts.createCompilerHost(parsed.options, true);
  const { fileExists, readFile } = host;
  host.fileExists = (path) => path === file || fileExists(path);
  host.readFile = (path) => (path === file ? text : readFile(path));
  const program = ts.createProgram([file], parsed.options, host);
  const source = program.getSourceFile(file);
  if (source === undefined) throw new Error("the snippet is not in the program");
  // The snippet only: the sources it imports are the business of `pnpm typecheck`.
  const reported = ts
    .getPreEmitDiagnostics(program, source)
    .map((d) => source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1);
  return [...new Set(reported)].sort((a, b) => a - b);
}

describe("defineActor with no prefab, compiled against the core sources", () => {
  it("factory-only types", () => {
    const refused = REFUSED.map((_line, index) => ACCEPTED.length + index + 1);
    expect(refusedLines([...ACCEPTED, ...REFUSED])).toEqual(refused);
  }, 120_000);
});
