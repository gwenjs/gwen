import { describe, expect, it } from "vitest";
import * as ts from "typescript";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** One wrong line a novice writes, and the diagnostics the type checker gives it. */
interface Probe {
  readonly name: string;
  readonly lines: readonly string[];
}

const PRELUDE = [
  'import { defineComponent, Types } from "../../src/schema";',
  'import { definePrefab } from "../../src/actor/runtime/define-prefab";',
  'import { defineActor } from "../../src/actor/runtime/define-actor";',
  'import { useActor } from "../../src/actor/runtime/use-actor";',
  'const Pos = defineComponent({ name: "Pos", schema: { x: Types.f32, y: Types.f32 } });',
  'const Weapon = defineComponent({ name: "Weapon", schema: { dmg: Types.f32 } });',
  "const Unit = definePrefab([Pos], {",
  "  init: (p: { x: number; y: number }, set) => {",
  "    set(Pos, { x: p.x, y: p.y });",
  "  },",
  "});",
  "const Base = definePrefab([Pos], {",
  "  init: (p: { x: number }, set) => {",
  "    set(Pos, { x: p.x });",
  "  },",
  "});",
];

const PROBES: readonly Probe[] = [
  {
    name: "1",
    lines: [
      "definePrefab([Pos], {",
      "  init: (_p: void, set) => {",
      "    set(Weapon, { dmg: 1 });",
      "  },",
      "});",
    ],
  },
  {
    name: "2",
    lines: [
      "definePrefab([Pos], {",
      "  init: (_p: void, set) => {",
      "    set(Pos, { z: 1 });",
      "  },",
      "});",
    ],
  },
  {
    name: "3",
    lines: [
      "definePrefab([Pos], {",
      "  init: (_p: void, set) => {",
      '    set(Pos, { x: "1" });',
      "  },",
      "});",
    ],
  },
  { name: "4", lines: ["useActor(defineActor(Unit, () => {})).spawn();"] },
  {
    name: "5",
    lines: [
      "definePrefab([Base, Pos], {",
      "  init: (p: { y: number }, set) => {",
      "    set(Pos, { y: p.y });",
      "  },",
      "});",
    ],
  },
  { name: "6", lines: ["defineActor(Unit, (props: { x: number; z: number }) => props.z);"] },
  { name: "option", lines: ['definePrefab([Pos], { name: "x", nmae: "x" });'] },
  {
    name: "break",
    lines: [
      "const gun = useActor(defineActor(Unit, (p: { x: number; y: number }) => p.x));",
      "const unit = useActor(defineActor(definePrefab([Pos]), () => {}));",
      'const o = { name: "x", extra: 1 }; definePrefab([Pos], o);',
      "[{ x: 1, y: 2 }].map(gun.spawn);",
      "[1].forEach(unit.spawn);",
      'type Handle<P> = import("../../src/actor/runtime/use-actor").ActorHandle<P, void>;',
      "<P>(h: Handle<P>, ...a: P extends void ? [] : [P]) => h.spawn(...a);",
      "definePrefab([Pos], { name: o.name });",
      "[{ x: 1, y: 2 }].map((p) => gun.spawn(p));",
      "[1].forEach(() => unit.spawn());",
      '<P>(h: Handle<P>, ...a: Parameters<Handle<P>["spawn"]>) => h.spawn(...a);',
    ],
  },
  {
    name: "ok",
    lines: [
      "definePrefab([Base, Pos], {",
      "  init: (p: { x: number; y: number }, set) => {",
      "    set(Pos, { y: p.y });",
      "  },",
      "});",
      "const Wide = defineActor(Unit, (props: { x: number; y: number; onHit: () => void }) => props.onHit);",
      "useActor(Wide).spawn({ x: 1, y: 2, onHit: () => {} });",
      "useActor(defineActor(Unit, (props) => props.x)).spawn({ x: 1, y: 2 });",
      "useActor(defineActor(definePrefab([Pos]), () => {})).spawn();",
    ],
  },
];

/** The diagnostics of each probe, flattened: one string per diagnostic, lines joined by `\n`. */
function diagnose(): Map<string, string[]> {
  const here = dirname(fileURLToPath(import.meta.url));
  const configPath = resolve(here, "../../tsconfig.test.json");
  const probeName = resolve(here, "prefab-messages.probe.ts");
  const ranges: { name: string; start: number; end: number }[] = [];
  const source: string[] = [...PRELUDE];
  for (const probe of PROBES) {
    source.push("{");
    ranges.push({
      name: probe.name,
      start: source.length,
      end: source.length + probe.lines.length,
    });
    source.push(...probe.lines, "}");
  }
  const probeSource = `${source.join("\n")}\n`;
  const readConfig = ts.readConfigFile(configPath, ts.sys.readFile);
  expect(readConfig.error).toBeUndefined();
  const parsed = ts.parseJsonConfigFileContent(readConfig.config, ts.sys, dirname(configPath));
  const options = { ...parsed.options, types: [] };
  const host = ts.createCompilerHost(options);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.fileExists = (file) => file === probeName || fileExists(file);
  host.readFile = (file) => (file === probeName ? probeSource : readFile(file));
  host.getSourceFile = (file, languageVersion, onError, shouldCreateSourceFile) =>
    file === probeName
      ? ts.createSourceFile(file, probeSource, languageVersion, true)
      : getSourceFile(file, languageVersion, onError, shouldCreateSourceFile);
  const program = ts.createProgram({ rootNames: [probeName], options, host });
  const probeFile = program.getSourceFile(probeName);
  if (probeFile === undefined) throw new Error("the probe file is missing");
  const found = new Map<string, string[]>();
  for (const diagnostic of [
    ...program.getSyntacticDiagnostics(probeFile),
    ...program.getSemanticDiagnostics(probeFile),
  ]) {
    const line = probeFile.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line;
    const name = ranges.find((r) => line >= r.start && line < r.end)?.name ?? "prelude";
    const list = found.get(name) ?? [];
    list.push(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
    found.set(name, list);
  }
  return found;
}

function firstLine(list: readonly string[] | undefined): string | undefined {
  return list?.[0]?.split("\n")[0];
}

describe("prefab messages a novice reads", () => {
  it("the 6 novice messages match their measured text", () => {
    const found = diagnose();
    expect(found.get("prelude")).toBeUndefined();
    expect(found.get("ok")).toBeUndefined();
    expect(
      firstLine(found.get("1"))?.endsWith(
        '\'"set(): component \\"Weapon\\" is not in the prefab"\'.',
      ),
    ).toBe(true);
    expect(firstLine(found.get("2"))).toBe(
      "Object literal may only specify known properties, and 'z' does not exist in type '{ x?: number; y?: number; }'.",
    );
    expect(firstLine(found.get("3"))).toBe("Type 'string' is not assignable to type 'number'.");
    expect(firstLine(found.get("4"))).toBe("Expected 1-2 arguments, but got 0.");
    expect(found.get("5")?.join("\n")).toContain(
      "Property '\"init(props): props must include the base prefab props\"' is missing",
    );
    expect(firstLine(found.get("option"))).toContain('"not a definePrefab option"');
    expect(found.get("6")).toHaveLength(1);
    expect(found.get("6")?.[0]).toContain(
      "Property 'z' is missing in type '{ x: number; y: number; }' but required in type '{ x: number; z: number; }'.",
    );
  });

  it("names the calls that stopped compiling", () => {
    const broken = diagnose().get("break") ?? [];
    const text = broken.join("\n");
    expect(broken).toHaveLength(4);
    expect(text).toContain('"not a definePrefab option"');
    expect(text.split("no properties in common with type 'SpawnPlace'")).toHaveLength(3);
    expect(text).toContain("not assignable to parameter of type 'SpawnArgs<P>'");
  });
});
