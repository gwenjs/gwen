/** A 2D dynamic body has a shape: each actor example that declares one names it. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  "api/physics2d.md",
  "physics/physics2d-composables.md",
  "advanced/actor-pool.md",
].flatMap((page) => [`docs/${page}`, `docs/fr/${page}`]);

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The calls of `name` under `node`, itself included. */
function callsOf(node: ts.Node, name: RegExp): ts.CallExpression[] {
  const found: ts.CallExpression[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isCallExpression(child) && ts.isIdentifier(child.expression)) {
      if (name.test(child.expression.text)) found.push(child);
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

/** True when the options literal of `call` has a `shape` property. */
function namesShape(call: ts.CallExpression): boolean {
  const [options] = call.arguments;
  if (options === undefined || !ts.isObjectLiteralExpression(options)) return false;
  return options.properties.some((property) => property.name?.getText() === "shape");
}

/** The `defineActor` blocks of `page` that call `useDynamicBody`: their place and their shape. */
function dynamicActors(page: string): { at: string; shaped: boolean }[] {
  const fences = extractFences(read(page), page);
  return fences
    .filter((fence) => fence.language === "ts" || fence.language === "typescript")
    .flatMap((fence) => {
      const source = ts.createSourceFile("fence.ts", fence.code, ts.ScriptTarget.Latest, true);
      return callsOf(source, /^defineActor$/).flatMap((actor) => {
        const bodies = callsOf(actor, /^useDynamicBody$/);
        if (bodies.length === 0) return [];
        const { line } = source.getLineAndCharacterOfPosition(actor.getStart());
        const shaped = callsOf(actor, /^use\w*Collider$/).length > 0 || bodies.some(namesShape);
        return [{ at: `${page}:${fence.line + line + 1}`, shaped }];
      });
    });
}

describe("the 2D dynamic body examples", () => {
  it("every 2D dynamic body example declares a shape", () => {
    const actors = PAGES.map((page) => ({ page, found: dynamicActors(page) }));
    // A page where the scan finds no actor proves nothing.
    expect(actors.filter(({ found }) => found.length === 0).map(({ page }) => page)).toEqual([]);
    const bare = actors.flatMap(({ found }) => found.filter(({ shaped }) => !shaped));
    expect(bare.map(({ at }) => at)).toEqual([]);
  });
});

/** The JSDoc block right above the exported function `name` of a 2D composable. */
function jsdocOf(file: string, name: string): string {
  const source = read(`packages/physics2d/src/composables/${file}`);
  const [head = ""] = source.split(`export function ${name}(`);
  return head.slice(head.lastIndexOf("/**"));
}

/** The first sentence of `page` that holds `mark`, its lines joined, or nothing. */
function sentenceOf(page: string, mark: string): string {
  const sentences = read(page).replace(/\n/g, " ").split(/\. /);
  return sentences.find((text) => text.includes(mark)) ?? "";
}

/** The words `text` does not say. */
const unsaid = (text: string, words: string[]) => words.filter((word) => !text.includes(word));

describe("the 2D grounded and body rules", () => {
  it("the grounded helper takes the foot box id", () => {
    const pages = ["docs/api/physics2d.md", "docs/fr/api/physics2d.md"];
    const sources = ["README.md", "src/helpers/queries.ts", "src/systems.ts"];
    const files = [...pages, ...sources.map((file) => `packages/physics2d/${file}`)];
    expect(files.filter((file) => read(file).includes("SENSOR_ID_FOOT"))).toEqual([]);
    const passing = [...pages, "packages/physics2d/src/systems.ts"];
    const call = "sensorId: foot.colliderId";
    expect(passing.filter((file) => !read(file).includes(call))).toEqual([]);
    expect(sentenceOf("docs/api/physics2d.md", "`sensorId` is required")).not.toBe("");
    expect(sentenceOf("docs/fr/api/physics2d.md", "`sensorId` est obligatoire")).not.toBe("");
  });

  it("the composable JSDoc states the body rules", () => {
    const round = [
      jsdocOf("use-sphere-collider.ts", "useSphereCollider"),
      jsdocOf("use-capsule-collider.ts", "useCapsuleCollider"),
    ];
    expect(round.filter((doc) => doc.includes("BODY_ALREADY_EXISTS"))).toEqual([]);
    const body = jsdocOf("use-dynamic-body.ts", "useDynamicBody");
    const thrown = "@throws {GwenError} `PHYSICS2D:BODY_ALREADY_EXISTS`";
    expect(unsaid(body, [thrown, "total mass", "densities"])).toEqual([]);
  });

  it("the frozen body sentence names every body", () => {
    const names = ["`useDynamicBody`", "`useKinematicBody`", "`useStaticBody`"];
    const en = sentenceOf("docs/advanced/actor-pool.md", "stays frozen");
    const fr = sentenceOf("docs/fr/advanced/actor-pool.md", "restent gelés");
    expect([unsaid(en, names), unsaid(fr, names)]).toEqual([[], []]);
  });

  it("the 2D box has the round options", () => {
    const words = ["Box", "Sphere", "Capsule"].map((kind) => `\`${kind}ColliderOptions<'2d'>\``);
    words.push("`sensor`", "`friction`", "`restitution`", "`oneWay`", "`isSensor`", "`material`");
    const en = sentenceOf("docs/api/physics-core.md", "`oneWay`");
    const fr = sentenceOf("docs/fr/api/physics-core.md", "`oneWay`");
    expect([unsaid(en, words), unsaid(fr, words)]).toEqual([[], []]);
  });
});
