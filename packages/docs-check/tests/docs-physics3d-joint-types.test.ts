import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const EN = "docs/physics/physics3d-composables.md";
const FR = "docs/fr/physics/physics3d-composables.md";

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** Lines from `heading` up to the next level-2 heading. */
function section(file: string, heading: string): string {
  const lines = read(file).split("\n");
  const start = lines.indexOf(heading);
  expect(start, `${file}: ${heading}`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

/** The `type` literals of `UseJointOpts`, in source order. */
function useJointTypes(): string[] {
  const source = read("packages/physics3d/src/composables/use-joint.ts");
  const start = source.indexOf("export type UseJointOpts =");
  const end = source.indexOf(";", start);
  const union = source.slice(start, end);
  return [...union.matchAll(/type: "([a-z]+)"/g)].map((match) => match[1] ?? "");
}

/** Lowercase words in the `//` comment of the `type:` line. */
function typeCommentNames(text: string): string[] {
  const line = text.split("\n").find((row) => /^\s*type:/.test(row));
  expect(line, "type line").toBeDefined();
  const comment = line?.split("//")[1] ?? "";
  return [...comment.matchAll(/[a-z]+/g)].map((match) => match[0]);
}

/** Quoted names on the list that follows `label`. */
function listNames(text: string, label: string): string[] {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.startsWith(label));
  expect(start, label).toBeGreaterThanOrEqual(0);
  const names: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === "" || line.startsWith("#")) break;
    names.push(...[...line.matchAll(/'([a-z]+)'/g)].map((match) => match[1] ?? ""));
  }
  return names;
}

function sorted(names: string[]): string[] {
  return [...names].sort();
}

function jointFence(file: string): Fence | undefined {
  return extractFences(read(file), file).find((fence) => fence.code.includes("useJoint("));
}

describe("physics3d useJoint docs", () => {
  it("the EN joints section lists exactly the useJoint types", () => {
    const text = section(EN, "## Joints");
    const expected = sorted(useJointTypes());
    expect({
      comment: sorted(typeCommentNames(text)),
      list: sorted(listNames(text, "Joint types:")),
      spherical: text.includes("spherical"),
      rope: text.includes("rope"),
    }).toEqual({
      comment: expected,
      list: expected,
      spherical: false,
      rope: false,
    });
  });

  it("the FR joints section lists exactly the useJoint types", () => {
    const text = section(FR, "## Articulations");
    const expected = sorted(useJointTypes());
    expect({
      comment: sorted(typeCommentNames(text)),
      list: sorted(listNames(text, "Types d'articulations :")),
      spherical: text.includes("spherical"),
      rope: text.includes("rope"),
    }).toEqual({
      comment: expected,
      list: expected,
      spherical: false,
      rope: false,
    });
  });

  it("the EN joints example passes limits as a tuple", () => {
    const text = section(EN, "## Joints");
    expect({
      tuple: /limits:\s*\[/.test(text),
      objectMin: text.includes("{ min"),
    }).toEqual({ tuple: true, objectMin: false });
  });

  it("the FR joints example passes limits as a tuple", () => {
    const text = section(FR, "## Articulations");
    expect({
      tuple: /limits:\s*\[/.test(text),
      objectMin: text.includes("{ min"),
    }).toEqual({ tuple: true, objectMin: false });
  });

  it("the joints example is a type-checked fence identical in EN and FR", () => {
    const en = jointFence(EN);
    const fr = jointFence(FR);
    const pair = en !== undefined && fr !== undefined ? [en, fr] : [];
    expect({
      tag: en?.tag ?? null,
      language: en?.language ?? "",
      frTag: fr?.tag ?? null,
      frLanguage: fr?.language,
      same: en !== undefined && en.code === fr?.code,
      imports: /^import /m.test(en?.code ?? ""),
      entityId: /\bEntityId\b/.test(en?.code ?? ""),
      bodyId: (en?.code ?? "").includes("bodyId"),
      failures: checkFences(pair).map((failure) => failure.message),
    }).toEqual({
      tag: "check",
      language: "ts",
      frTag: "check",
      frLanguage: "ts",
      same: true,
      imports: true,
      entityId: true,
      bodyId: false,
      failures: [],
    });
  });
});
