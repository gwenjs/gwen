/**
 * Layout of the actor definition file after the split of #829.
 *
 * The files are read as text. A file that does not exist reads as "", so a
 * missing child file fails on the count of its declarations, not on a read error.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const runtime = path.resolve(here, "../../src/actor/runtime");
const repoRoot = path.resolve(here, "../../../..");

/** Source text of a file, or "" when the file does not exist. */
function read(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

const entry = read(path.join(runtime, "define-actor.ts"));

/** How many times `name` is declared at the top level of `source`. */
function declarations(source: string, name: string): number {
  const pattern = new RegExp(`^(export )?(function|const|class|interface) ${name}\\b`, "gm");
  return [...source.matchAll(pattern)].length;
}

/** Each name is declared once in `home` and never in `define-actor.ts`. */
function expectHome(home: string, names: readonly string[]): void {
  const source = read(path.join(runtime, home));
  for (const name of names) {
    expect(declarations(source, name), `${name} in ${home}`).toBe(1);
    expect(declarations(entry, name), `${name} in define-actor.ts`).toBe(0);
  }
}

/** Names inside the braces of every `export [type] { ... } from "<from>"` line of `source`. */
function reExports(source: string, from: string, typeOnly: boolean): string[][] {
  const pattern = /^export (type )?\{([^}]*)\} from "([^"]+)";?$/gm;
  return [...source.matchAll(pattern)]
    .filter((match) => (match[1] !== undefined) === typeOnly && match[3] === from)
    .map((match) =>
      (match[2] ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    );
}

/** Names inside the braces of every value `import { ... } from "<from>"` line of `source`. */
function imports(source: string, from: string): string[][] {
  const pattern = /^import \{([^}]*)\} from "([^"]+)";?$/gm;
  return [...source.matchAll(pattern)]
    .filter((match) => match[2] === from)
    .map((match) =>
      (match[1] ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    );
}

describe("define-actor layout", () => {
  it("actor-context.ts holds its declarations once", () => {
    expectHome("actor-context.ts", [
      "_actorCtx",
      "_actorScopes",
      "ActorTables",
      "actorTablesFor",
      "actorIdentityFor",
      "_getActorEntityId",
      "useEntityId",
      "tryUseEntityId",
    ]);
  });

  it("definition-instances.ts holds its declaration once", () => {
    expectHome("definition-instances.ts", ["DefinitionInstances"]);
  });

  it("lifecycle.ts holds its declarations once", () => {
    expectHome("lifecycle.ts", [
      "onStart",
      "onDestroy",
      "onReset",
      "onRelease",
      "onEnable",
      "onDisable",
    ]);
    expect(read(path.join(runtime, "lifecycle.ts"))).toContain(
      'import { _actorCtx } from "./actor-context";',
    );
  });

  it("incomplete-definition.ts holds its declaration once", () => {
    expectHome("incomplete-definition.ts", ["incompleteActorDefinition"]);
    expect(read(path.join(runtime, "incomplete-definition.ts"))).toMatch(
      /^export function incompleteActorDefinition\b/m,
    );
  });

  it("actor-teardown.ts holds its declarations once", () => {
    expectHome("actor-teardown.ts", ["ActorCore", "createActorTeardown"]);
  });

  it("actor-teardown.ts exports only ActorCore and createActorTeardown", () => {
    const source = read(path.join(runtime, "actor-teardown.ts"));
    const exported = [...source.matchAll(/^export (?:type|interface|function|const|class) (\w+)/gm)]
      .map((match) => match[1])
      .sort();
    expect(exported).toEqual(["ActorCore", "createActorTeardown"]);
  });

  it("actor-spawn.ts holds its declarations once", () => {
    expectHome("actor-spawn.ts", ["SpawnCore", "createActorSpawn"]);
  });

  it("actor-context.ts imports ActorContext as a type", () => {
    const source = read(path.join(runtime, "actor-context.ts"));
    expect(source).toContain('import type { ActorContext } from "./define-actor";');
    expect(source).toMatch(/^export const _actorCtx\b/m);
    expect(source).toMatch(/^export const _actorScopes\b/m);
  });

  it("define-actor.ts re-exports every moved name", () => {
    // Source-text check: on the base these lines are absent, whatever the
    // runtime exports of the module are.
    const lifecycle = ["onDestroy", "onDisable", "onEnable", "onReset", "onRelease", "onStart"];
    const expected: Array<{ typeOnly: boolean; from: string; names: string[] }> = [
      {
        typeOnly: false,
        from: "./actor-context",
        names: ["actorIdentityFor", "actorTablesFor", "tryUseEntityId", "useEntityId"],
      },
      { typeOnly: false, from: "./actor-context", names: ["_getActorEntityId"] },
      { typeOnly: true, from: "./actor-context", names: ["ActorTables"] },
      { typeOnly: false, from: "./definition-instances", names: ["DefinitionInstances"] },
      { typeOnly: false, from: "./lifecycle", names: lifecycle },
    ];
    for (const { typeOnly, from, names } of expected) {
      const lines = reExports(entry, from, typeOnly).filter(
        (found) => found.join() === names.join(),
      );
      expect(lines.length, `export of ${names.join(", ")} from ${from}`).toBe(1);
    }

    // The entry imports each widened name, one line per import.
    const wanted: Array<{ from: string; names: string[] }> = [
      { from: "./actor-context", names: ["_actorCtx"] },
      { from: "./definition-instances", names: ["DefinitionInstances"] },
      { from: "./incomplete-definition", names: ["incompleteActorDefinition"] },
    ];
    for (const { from, names } of wanted) {
      const lines = imports(entry, from).filter((found) => found.join() === names.join());
      expect(lines.length, `import of ${names.join(", ")} from ${from}`).toBe(1);
    }
  });

  it("define-actor.ts imports only _actorScopes from actor-context", () => {
    const lines = imports(entry, "./actor-context");
    expect({
      scopesLines: lines.filter((names) => names.join() === "_actorScopes").length,
      tablesLines: lines.filter((names) => names.includes("actorTablesFor")).length,
    }).toEqual({ scopesLines: 1, tablesLines: 0 });
  });

  it("cast-exemptions lists actor-spawn.ts before define-actor.ts", () => {
    const config: { overrides: Array<{ files: string[] }> } = JSON.parse(
      read(path.join(repoRoot, "scripts/oxlint/cast-exemptions.json")),
    );
    const files = config.overrides.flatMap((override) => override.files);
    const defineActor = files.indexOf("packages/core/src/actor/runtime/define-actor.ts");
    expect(defineActor).toBeGreaterThanOrEqual(0);
    expect(files[defineActor - 1]).toBe("packages/core/src/actor/runtime/actor-spawn.ts");
  });

  it("cast-exemptions lists lifecycle.ts after instance-api.ts", () => {
    const config: { overrides: Array<{ files: string[] }> } = JSON.parse(
      read(path.join(repoRoot, "scripts/oxlint/cast-exemptions.json")),
    );
    const files = config.overrides.flatMap((override) => override.files);
    const instanceApi = files.indexOf("packages/core/src/actor/runtime/instance-api.ts");
    expect(instanceApi).toBeGreaterThanOrEqual(0);
    expect(files[instanceApi + 1]).toBe("packages/core/src/actor/runtime/lifecycle.ts");
  });
});
