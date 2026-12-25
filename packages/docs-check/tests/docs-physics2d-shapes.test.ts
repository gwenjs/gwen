/** A 2D dynamic body has a shape: each actor example that declares one names it. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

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

/** The JSDoc block right above the exported function `name` of `file`. */
function docAbove(file: string, name: string): string {
  const [head = ""] = read(file).split(`export function ${name}(`);
  return head.slice(head.lastIndexOf("/**"));
}

/** The JSDoc block right above the exported function `name` of a 2D composable. */
const jsdocOf = (file: string, name: string) =>
  docAbove(`packages/physics2d/src/composables/${file}`, name);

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

/** Each section of `page` under a heading that starts with `head`, up to a heading as high. */
function sectionsOf(page: string, head: string): string[] {
  const lines = read(page).split("\n");
  const higher = new RegExp(`^#{1,${head.indexOf(" ")}} `);
  return lines.flatMap((line, start) => {
    if (!line.startsWith(head)) return [];
    const end = lines.findIndex((next, at) => at > start && higher.test(next));
    return [lines.slice(start, end === -1 ? undefined : end).join("\n")];
  });
}

/** The text on one line, so that a sentence matches across a line break. */
const joined = (text: string) => text.replace(/\s+/g, " ");

/** Each rule of a body, in all the words that say it: once on a page, in the section. */
const RULES = {
  en: [
    /at most one body composable/gi,
    /any number of shapes|several shapes/gi,
    /in any (call )?order|before or after/gi,
    /none means static|no body composable/gi,
    /touches nothing|nothing can touch/gi,
    /total mass/gi,
  ],
  fr: [
    /au plus un composable de corps/gi,
    /autant de formes|plusieurs formes/gi,
    /n'importe quel ordre|avant ou après/gi,
    /aucun veut dire statique|sans composable de corps/gi,
    /ne touche rien|rien ne peut le toucher/gi,
    /masse totale/gi,
  ],
};
/** Words of the rules as the pages said them before the section. */
const REPLACED = [
  "the one body of the actor",
  "Each actor needs exactly one body composable",
  "l'unique corps de l'acteur",
  "Chaque acteur a besoin d'exactement un composable de corps",
];

/** The body and shape calls of the three examples, in order. */
const BODY_CALL = "useDynamicBody({ fixedRotation: true })";
const CAPSULE_CALL = "useCapsuleCollider({ radius: 8, height: 32, friction: 0 })";
const FOOT_CALL = "useBoxCollider({ w: 12, h: 4, offsetY: 18, sensor: true })";
const EXAMPLES = [
  [BODY_CALL, CAPSULE_CALL, FOOT_CALL],
  ["useKinematicBody()", "useBoxCollider({ w: 96, h: 12, oneWay: true })"],
  ["useBoxCollider({ w: 200, h: 200, sensor: true })"],
];

describe("the 2D body and shapes pages", () => {
  it("the body and shapes section", () => {
    const pages = ["physics/physics2d-composables.md", "api/physics2d.md"].flatMap((page) => [
      { file: `docs/${page}`, head: "## Body and shapes", rules: RULES.en },
      { file: `docs/fr/${page}`, head: "## Corps et formes", rules: RULES.fr },
    ]);
    for (const { file, head, rules } of pages) {
      const sections = sectionsOf(file, head);
      expect({ file, sections: sections.length }).toEqual({ file, sections: 1 });
      const [section = ""] = sections;
      const text = joined(read(file));
      const count = (within: string, rule: RegExp) => within.match(rule)?.length ?? 0;
      const said = rules.map((rule) => [count(joined(section), rule), count(text, rule)]);
      expect({ file, said }).toEqual({ file, said: rules.map(() => [1, 1]) });
      expect({ file, kept: REPLACED.filter((words) => text.includes(words)) }).toEqual({
        file,
        kept: [],
      });
      const fences = extractFences(section, file);
      expect({ file, tags: fences.map((fence) => fence.tag) }).toEqual({
        file,
        tags: ["check", "check", "check"],
      });
      const calls = fences.map((fence) => fence.code.match(/use\w+(Body|Collider)\([^)]*\)/g));
      expect({ file, calls }).toEqual({ file, calls: EXAMPLES });
      expect(checkFences(fences)).toEqual([]);
    }
  });

  it("the pool shape sentence", () => {
    const pages = [
      {
        file: "docs/physics/physics2d-composables.md",
        said: "In a pool, each life builds a new 2D body with the shapes of the factory. A shape added by a `usePhysics2D()` call is gone in the next life.",
        old: "is lost when a pooled actor is reused",
      },
      {
        file: "docs/fr/physics/physics2d-composables.md",
        said: "Dans un pool, chaque vie construit un nouveau corps 2D avec les formes de la factory. Une forme ajoutée par un appel à `usePhysics2D()` a disparu à la vie suivante.",
        old: "est perdu quand un acteur du pool est réutilisé",
      },
    ];
    const counts = pages.map(({ file, said, old }) => {
      const text = joined(read(file));
      return [text.split(said).length - 1, text.split(old).length - 1];
    });
    expect(counts).toEqual([
      [1, 0],
      [1, 0],
    ]);
  });

  it("the grounded example has a moving body", () => {
    const head = "### createPlatformerGroundedSystem(opts)";
    const examples = [
      docAbove("packages/physics2d/src/systems.ts", "createPlatformerGroundedSystem"),
      ...["docs/api/physics2d.md", "docs/fr/api/physics2d.md"].map((page) =>
        sectionsOf(page, head).join("\n"),
      ),
    ];
    /** True when the body and the capsule are both declared before the foot box. */
    const ordered = examples.map((text) => {
      const foot = text.indexOf(FOOT_CALL);
      return [BODY_CALL, CAPSULE_CALL]
        .map((call) => text.indexOf(call))
        .every((at) => at >= 0 && at < foot);
    });
    expect(ordered).toEqual([true, true, true]);
  });
});
