/** The 3D cast pages and JSDoc: distances in metres, and the space of each witness point. */
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const EN = {
  direction:
    "The direction of a cast (`castRay`, `castShape`, `useRaycast`, `useShapeCast`) can have " +
    "any length but zero: only its direction counts. `distance` and `maxDist` are in metres.",
  witnesses:
    "`witnessA` is on the collider that was hit, in world space: the same as `point`. " +
    "`witnessB` is on the moving shape, in its local space (before its rotation and position).",
};

const FR = {
  direction:
    "La direction d'un cast (`castRay`, `castShape`, `useRaycast`, `useShapeCast`) peut avoir " +
    "n'importe quelle longueur sauf zéro : seule son orientation compte. `distance` et " +
    "`maxDist` sont en mètres.",
  witnesses:
    "`witnessA` est sur le collider touché, en espace monde : c'est le même point que `point`. " +
    "`witnessB` est sur la forme déplacée, dans son espace local (avant sa rotation et sa " +
    "position).",
};

const PAGES = [
  ["docs/api/physics3d.md", EN],
  ["docs/fr/api/physics3d.md", FR],
  ["docs/physics/physics3d-composables.md", EN],
  ["docs/fr/physics/physics3d-composables.md", FR],
] as const;

const read = (file: string): string =>
  readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Which pages hold the sentences `of` picks in their language. */
function pagesThatSay(of: (language: typeof EN) => string) {
  return PAGES.map(([file, language]) => ({
    file,
    says: oneLine(read(file)).includes(of(language)),
  }));
}

const EVERY_PAGE = PAGES.map(([file]) => ({ file, says: true }));

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
}

const JOINTS = parse("packages/physics3d/src/types/joints.ts");
const API = parse("packages/physics3d/src/types/api.ts");

/** The member `member` of the interface `owner`. */
function memberOf(source: ts.SourceFile, owner: string, member: string): ts.TypeElement {
  const found = source.statements
    .filter(ts.isInterfaceDeclaration)
    .find((node) => node.name.text === owner)
    ?.members.find((node) => node.name?.getText(source) === member);
  if (found === undefined) throw new Error(`no ${owner}.${member} in ${source.fileName}`);
  return found;
}

/** The JSDoc text of a member, on one line. */
function docOf(source: ts.SourceFile, owner: string, member: string): string {
  const comments = ts
    .getJSDocCommentsAndTags(memberOf(source, owner, member))
    .filter(ts.isJSDoc)
    .map((doc) => ts.getTextOfJSDocComment(doc.comment) ?? "");
  return oneLine(comments.join(" "));
}

/** The `@param` text of the parameter `name` of a `Physics3DAPI` method, on one line. */
function paramDocOf(method: string, name: string): string {
  const signature = memberOf(API, "Physics3DAPI", method);
  if (!ts.isMethodSignature(signature)) throw new Error(`${method} is not a method`);
  const parameter = signature.parameters.find((node) => node.name.getText(API) === name);
  if (parameter === undefined) throw new Error(`no parameter ${name} in ${method}`);
  const comments = ts
    .getJSDocParameterTags(parameter)
    .map((tag) => ts.getTextOfJSDocComment(tag.comment) ?? "");
  return oneLine(comments.join(" "));
}

describe("physics3d cast documentation", () => {
  it("the cast pages say only the direction counts and distances are metres", () => {
    expect(pagesThatSay((language) => language.direction)).toEqual(EVERY_PAGE);
  });

  it("the cast pages give the space of each witness point", () => {
    expect(pagesThatSay((language) => language.witnesses)).toEqual(EVERY_PAGE);
  });

  it("the JSDoc of the witness points gives their space", () => {
    const owners = ["ShapeHit", "ShapeCastSlotResult", "ShapeCastHandle"];
    const docs = owners.map((owner) => [
      owner,
      docOf(JOINTS, owner, "witnessA"),
      docOf(JOINTS, owner, "witnessB"),
    ]);
    expect(docs).toEqual(
      owners.map((owner) => [
        owner,
        "Witness point on the hit collider, in world space: the same as `point`.",
        "Witness point on the moving shape, in its local space (before its rotation and position).",
      ]),
    );
  });

  it("the JSDoc of the cast directions says the length does not count", () => {
    const rule = "any length but zero, only its direction counts";
    const docs = [
      ["castRay direction", paramDocOf("castRay", "direction")],
      ["RaycastOpts.direction", docOf(JOINTS, "RaycastOpts", "direction")],
      ["castShape dir", paramDocOf("castShape", "dir")],
      ["ShapeCastOpts.direction", docOf(JOINTS, "ShapeCastOpts", "direction")],
    ] as const;
    expect(docs.map(([name, doc]) => [name, doc.includes(rule) ? rule : doc])).toEqual(
      docs.map(([name]) => [name, rule]),
    );
  });
});
