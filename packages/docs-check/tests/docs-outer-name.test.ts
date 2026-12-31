/** @file The composables of the kit guide and of the `useEntityId` JSDoc name themselves (#2073). */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

const PAGES = [
  {
    file: "docs/kit/custom-plugin.md",
    actorRule:
      "The first line of a composable that needs an actor is `useEntityId('useMyThing')`, whatever it calls next.",
    engineRule:
      "A composable of a system or of a scene starts with `useEngine('useMyThing')`. It checks only that an engine is current.",
  },
  {
    file: "docs/fr/kit/custom-plugin.md",
    actorRule:
      "La première ligne d'un composable qui a besoin d'un acteur est `useEntityId('useMyThing')`, quoi qu'il appelle ensuite.",
    engineRule:
      "Un composable de système ou de scène commence par `useEngine('useMyThing')`. Il vérifie seulement qu'un moteur est courant.",
  },
];

const ACTOR_CALLS = [
  "useEntityId",
  "useSelf",
  "useStates",
  "onFactoryEnd",
  "onStart",
  "onDestroy",
  "onRelease",
  "onReset",
  "onEnable",
  "onDisable",
  "useTransform",
  "useTransform3D",
  "useChildren",
  "useComponent",
];
const ENGINE_CALLS = ["useService", "useEngine"];

/** A `use*` function of a sample. */
interface Sample {
  readonly name: string;
  readonly calls: ReadonlySet<string>;
  /** Its first statement, when that is a call with a string: `useEngine('useX')`. */
  readonly first: string | undefined;
  readonly fence: Fence;
}

function namedCall(statement: ts.Statement | undefined): string | undefined {
  let node: ts.Expression | undefined;
  if (statement !== undefined && ts.isVariableStatement(statement)) {
    node = statement.declarationList.declarations[0]?.initializer;
  } else if (statement !== undefined && ts.isExpressionStatement(statement)) {
    node = statement.expression;
  }
  if (node === undefined || !ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) {
    return undefined;
  }
  const name = node.arguments[0];
  if (name === undefined || !ts.isStringLiteral(name)) return undefined;
  return `${node.expression.text}('${name.text}')`;
}

function samplesOf(fences: readonly Fence[]): Sample[] {
  const samples: Sample[] = [];
  for (const fence of fences) {
    if (fence.code.includes("❌")) continue;
    const source = ts.createSourceFile("sample.ts", fence.code, ts.ScriptTarget.ES2022, true);
    for (const node of source.statements) {
      if (!ts.isFunctionDeclaration(node) || node.body === undefined) continue;
      const name = node.name?.text ?? "";
      if (!/^use[A-Z]/.test(name)) continue;
      const calls = new Set<string>();
      const visit = (child: ts.Node): void => {
        if (ts.isCallExpression(child) && ts.isIdentifier(child.expression)) {
          calls.add(child.expression.text);
        }
        ts.forEachChild(child, visit);
      };
      visit(node.body);
      samples.push({ name, calls, first: namedCall(node.body.statements[0]), fence });
    }
  }
  return samples;
}

const needsActor = (sample: Sample): boolean => ACTOR_CALLS.some((call) => sample.calls.has(call));
const needsEngine = (sample: Sample): boolean =>
  !needsActor(sample) && ENGINE_CALLS.some((call) => sample.calls.has(call));

/**
 * What one page misses: its rule, a `required` sample, a first line `opener('<name>')`, or a new
 * sample (`checked`) that is a `ts check` fence and compiles.
 */
function pageProblems(
  file: string,
  rule: string,
  needs: (sample: Sample) => boolean,
  opener: string,
  required: readonly string[],
  checked: string,
): string[] {
  const page = read(file);
  const problems: string[] = [];
  if (!page.replace(/\s+/g, " ").includes(rule)) problems.push(`${file}: the rule is missing`);
  const samples = samplesOf(extractFences(page, file)).filter(needs);
  for (const name of required) {
    if (!samples.some((sample) => sample.name === name)) problems.push(`${file}: no ${name}`);
  }
  for (const sample of samples) {
    if (sample.first !== `${opener}('${sample.name}')`) {
      problems.push(`${file}: ${sample.name} does not start with ${opener}('${sample.name}')`);
    }
  }
  const fences = samples.filter((sample) => sample.name === checked).map((sample) => sample.fence);
  if (fences.some((fence) => fence.tag !== "check")) problems.push(`${file}: ${checked} unchecked`);
  problems.push(...checkFences(fences).map((failure) => failure.message));
  return problems;
}

describe("composable samples name themselves", () => {
  it("each guide composable that needs an actor names itself first", () => {
    const problems = PAGES.flatMap(({ file, actorRule }) =>
      pageProblems(
        file,
        actorRule,
        needsActor,
        "useEntityId",
        ["useMySprite", "usePlatformerMovement"],
        "usePlatformerMovement",
      ),
    );
    expect(problems).toEqual([]);
  });

  it("each guide composable that needs an engine names itself first", () => {
    const problems = PAGES.flatMap(({ file, engineRule }) =>
      pageProblems(
        file,
        engineRule,
        needsEngine,
        "useEngine",
        ["useParticles", "useMyResource", "useFrameNumber"],
        "useFrameNumber",
      ),
    );
    expect(problems).toEqual([]);
  });

  it("the useEntityId JSDoc plugin composable names itself", () => {
    const file = "packages/core/src/actor/runtime/actor-context.ts";
    const source = read(file);
    const head = source.slice(0, source.indexOf("export function useEntityId("));
    const jsdoc = head.slice(head.lastIndexOf("/**")).replace(/^ \* ?/gm, "");
    const fences = extractFences(jsdoc, file);
    const plugin = samplesOf(fences).find((sample) => sample.name === "useSprite");
    const game = fences.find((fence) => fence.code.includes("defineActor(EnemyPrefab"));
    expect({
      plugin: plugin?.first,
      gameStaysBare: game?.code.includes("useEntityId()"),
    }).toEqual({ plugin: "useEntityId('useSprite')", gameStaysBare: true });
  });
});
