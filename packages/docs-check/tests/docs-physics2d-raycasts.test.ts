/** The "Raycasts" section of the 2D composables guide, in English and in French. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  {
    file: "docs/physics/physics2d-composables.md",
    head: "## Raycasts {#raycasts}",
    next: "## In Practice",
    summary: "## API Summary",
    link: "](/api/physics2d#cast-ray)",
    surprises: [
      "The answer is that of the last physics step",
      "The `normal` and `point` vectors and the `entities` array are reused",
      "Sensors are hit",
      "`hit` can be `true` with `entity` `undefined`",
      "`solid`",
      "starts inside a shape hits it at distance 0",
      "`false`: it hits the far side",
      "`distance` is in world units",
      "An overlap lists entities, 16 at most",
    ],
    ownGroups: [
      "The enemy and the player each have their own group, not `wall`: a collider with no group is seen by every group query.",
      "The ground it rests on has its own group, not `wall`: a touched collider hits at distance 0.",
    ],
  },
  {
    file: "docs/fr/physics/physics2d-composables.md",
    head: "## Lancers de rayons {#raycasts}",
    next: "## En pratique",
    summary: "## Résumé de l'API",
    link: "](/fr/api/physics2d#cast-ray)",
    surprises: [
      "La réponse est celle du dernier pas de physique",
      "Les vecteurs `normal` et `point` et le tableau `entities` sont réutilisés",
      "Les capteurs sont touchés",
      "`hit` peut valoir `true` avec `entity` `undefined`",
      "`solid`",
      "part de l'intérieur d'une forme la touche à distance 0",
      "`false` : il touche la face opposée",
      "`distance` est en unités monde",
      "au plus 16 entités",
    ],
    ownGroups: [
      "L'ennemi et le joueur ont chacun leur groupe, pas `wall` : un collider sans groupe est vu par toute requête de groupe.",
      "Le sol qui la porte a son propre groupe, pas `wall` : un collider touché répond à la distance 0.",
    ],
  },
];
type Page = (typeof PAGES)[number];

function linesOf(file: string): string[] {
  return readFileSync(path.join(repoRoot, file), "utf8").split("\n");
}

/** The text from the line `head` to the next heading of level 1 or 2, or nothing. */
function sectionOf(file: string, head: string): string {
  const lines = linesOf(file);
  const start = lines.indexOf(head);
  if (start === -1) return "";
  const end = lines.findIndex((line, at) => at > start && /^##? /.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

const fencesOf = (page: Page) => extractFences(sectionOf(page.file, page.head), page.file);

/** The section of `page` without its code, on one line. */
const proseOf = (page: Page) =>
  sectionOf(page.file, page.head)
    .replace(/^```[\s\S]*?^```$/gm, "")
    .replace(/\s+/g, " ");

const parse = (code: string) => ts.createSourceFile("fence.ts", code, ts.ScriptTarget.Latest, true);

/** The nodes under `root` that `is` accepts, in order. */
function nodesOf<T extends ts.Node>(root: ts.Node, is: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  const visit = (node: ts.Node): void => {
    if (is(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

/** The source of `node` on one line. */
const flat = (node: ts.Node | undefined) => node?.getText().replace(/\s+/g, " ");

const callsOf = (root: ts.Node, name: RegExp) =>
  nodesOf(root, ts.isCallExpression).filter((call) => name.test(flat(call.expression) ?? ""));

/** The properties of the object literal `node`, by name. */
function propertiesOf(node: ts.Node | undefined): Map<string, ts.Node> {
  const found = new Map<string, ts.Node>();
  if (node === undefined || !ts.isObjectLiteralExpression(node)) return found;
  for (const property of node.properties) {
    if (ts.isPropertyAssignment(property)) {
      found.set(property.name.getText(), property.initializer);
    } else if (ts.isShorthandPropertyAssignment(property)) {
      found.set(property.name.text, property.name);
    }
  }
  return found;
}

/** The one fence of the section that calls `name`: its source, constants and options. */
function exampleOf(page: Page, name: string) {
  const call = new RegExp(`^${name}$`);
  const sources = fencesOf(page)
    .map((fence) => parse(fence.code))
    .filter((source) => callsOf(source, call).length > 0);
  const [source = parse("")] = sources;
  const constants = new Map(
    nodesOf(source, ts.isVariableDeclaration).map((node) => [
      node.name.getText(),
      flat(node.initializer),
    ]),
  );
  const calls = callsOf(source, call);
  const options = propertiesOf(calls[0]?.arguments.at(-1));
  /** The text of an option, or of the constant it names. */
  const option = (key: string) => {
    const text = flat(options.get(key));
    return text === undefined ? undefined : (constants.get(text) ?? text);
  };
  /** The variable that holds what `name` returns. */
  const result = [...constants].find(([, value]) => value?.startsWith(`${name}(`))?.[0];
  return { found: sources.length, source, constants, options, option, result };
}

/** The calls and the returned values of the `origin` function of an example. */
function originOf(origin: ts.Node | undefined) {
  if (origin === undefined || !ts.isArrowFunction(origin)) return undefined;
  return {
    calls: nodesOf(origin.body, ts.isCallExpression).map(flat),
    returned: nodesOf(origin.body, ts.isReturnStatement).map((node) => flat(node.expression)),
  };
}

/** What an example says of an actor that casts from its own body. */
function fromBody({ constants, options }: ReturnType<typeof exampleOf>) {
  return {
    origin: originOf(options.get("origin")),
    id: constants.get("id"),
    physics: constants.get("physics"),
    ignore: flat(options.get("ignore")),
  };
}

const BODY_ORIGIN = {
  origin: { calls: ["physics.getPosition(id, pose)"], returned: ["pose"] },
  id: "useEntityId()",
  physics: "usePhysics2D()",
  ignore: "id",
};

/** The group names of the `defineCollisions` table of an example, sorted. */
function tableOf({ source }: ReturnType<typeof exampleOf>): string[] {
  const [table] = callsOf(source, /^defineCollisions$/);
  return [...propertiesOf(table?.arguments[0]).keys()].sort();
}

/** The code of `source` without its comments. */
const bare = (code: string) => ts.createPrinter({ removeComments: true }).printFile(parse(code));

describe("the 2D raycasts guide", () => {
  it("the raycasts section", () => {
    for (const { file, head, next } of PAGES) {
      const lines = linesOf(file);
      const sections = lines.filter((line) => line === head).length;
      const after = lines.slice(lines.indexOf(head) + 1).find((line) => line.startsWith("## "));
      expect({ file, sections, after }).toEqual({ file, sections: 1, after: next });
    }
  });

  it("the ground ray", () => {
    for (const page of PAGES) {
      const example = exampleOf(page, "useRaycast");
      const colliders = callsOf(example.source, /^use\w*Collider$/);
      const sizes = propertiesOf(colliders[0]?.arguments[0]);
      const half = Number(flat(sizes.get("height") ?? sizes.get("h"))) / 2;
      const reach = Number(example.option("maxDist"));
      expect({
        file: page.file,
        found: example.found,
        actors: callsOf(example.source, /^defineActor$/).length,
        colliders: colliders.length,
        direction: example.option("direction"),
        reaches: reach > half && reach <= half + 4,
        ...fromBody(example),
      }).toEqual({
        file: page.file,
        found: 1,
        actors: 1,
        colliders: 1,
        direction: "{ x: 0, y: 1 }",
        reaches: true,
        ...BODY_ORIGIN,
      });
    }
  });

  it("the line of sight", () => {
    for (const page of PAGES) {
      const example = exampleOf(page, "castRay");
      const returned = nodesOf(example.source, ts.isReturnStatement);
      expect({
        file: page.file,
        found: example.found,
        origin: example.option("origin"),
        direction: example.option("direction"),
        maxDist: example.option("maxDist"),
        groups: example.option("groups"),
        result: example.result,
        seen: returned.map((node) => flat(node.expression)),
      }).toEqual({
        file: page.file,
        found: 1,
        origin: "enemy",
        direction: "{ x: player.x - enemy.x, y: player.y - enemy.y }",
        maxDist: "Math.hypot(direction.x, direction.y)",
        groups: "[Groups.wall]",
        result: "hit",
        seen: ["!hit.hit"],
      });
    }
  });

  it("the box that fits", () => {
    for (const page of PAGES) {
      const example = exampleOf(page, "useShapeCast");
      expect({
        file: page.file,
        found: example.found,
        shape: flat(propertiesOf(example.options.get("shape")).get("type")),
        direction: example.option("direction"),
        reaches: Number(example.option("maxDist")) > 0,
        groups: example.option("groups"),
        result: example.result,
        fits: example.constants.get("fits"),
        ...fromBody(example),
      }).toEqual({
        file: page.file,
        found: 1,
        shape: '"box"',
        direction: "{ x: 1, y: 0 }",
        reaches: true,
        groups: "[Groups.wall]",
        result: "side",
        fits: "!side.hit",
        ...BODY_ORIGIN,
      });
    }
  });

  it("the blast", () => {
    for (const page of PAGES) {
      const example = exampleOf(page, "useOverlap");
      const reads = nodesOf(example.source, ts.isPropertyAccessExpression).map(flat);
      expect({
        file: page.file,
        found: example.found,
        shape: flat(propertiesOf(example.options.get("shape")).get("type")),
        groups: example.option("groups"),
        result: example.result,
        listed: reads.includes("blast.entities"),
      }).toEqual({
        file: page.file,
        found: 1,
        shape: '"sphere"',
        groups: "[Groups.enemy]",
        result: "blast",
        listed: true,
      });
    }
  });

  it("the raycast examples typecheck and match", () => {
    const pages = PAGES.map((page) => fencesOf(page));
    expect(pages.map((fences) => fences.length >= 4)).toEqual([true, true]);
    const tags = pages.flat().map((fence) => `${fence.language} ${fence.tag}`);
    expect(tags.filter((tag) => tag !== "ts check")).toEqual([]);
    expect(checkFences(pages.flat())).toEqual([]);
    const [en, fr] = pages.map((fences) => fences.map((fence) => bare(fence.code)));
    expect(fr).toEqual(en);
  });

  it("the raycast prose and tables give the ground, the enemy and the player a group", () => {
    for (const page of PAGES) {
      const prose = proseOf(page);
      expect({
        file: page.file,
        sight: tableOf(exampleOf(page, "castRay")),
        box: tableOf(exampleOf(page, "useShapeCast")),
        unsaid: page.ownGroups.filter((words) => !prose.includes(words)),
      }).toEqual({
        file: page.file,
        sight: ["enemy", "player", "wall"],
        box: ["ground", "wall"],
        unsaid: [],
      });
    }
  });

  it("the ray surprises", () => {
    for (const page of PAGES) {
      const prose = proseOf(page);
      const unsaid = page.surprises.filter((words) => !prose.includes(words));
      expect({ file: page.file, unsaid }).toEqual({ file: page.file, unsaid: [] });
    }
  });

  it("the ray rows of the summary", () => {
    const names = ["castRay", "castShape", "useRaycast", "useShapeCast", "useOverlap"];
    for (const { file, summary } of PAGES) {
      const lines = sectionOf(file, summary).split("\n");
      const rows = names.map((name) => [
        name,
        lines.filter((line) => line.startsWith(`| \`${name}(`)).length,
      ]);
      expect({ file, rows }).toEqual({ file, rows: names.map((name) => [name, 1]) });
    }
  });

  it("the ray api link", () => {
    for (const page of PAGES) {
      const section = sectionOf(page.file, page.head);
      const tables = section.split("\n").filter((line) => line.trimStart().startsWith("|"));
      expect({ file: page.file, linked: section.includes(page.link), tables }).toEqual({
        file: page.file,
        linked: true,
        tables: [],
      });
    }
  });
});
