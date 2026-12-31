// gwen:features reach — what a module takes of its sources, and when each take counts.
import { describe, expect, it } from "vitest";
import { reachOf, reaches, type Asked } from "../../src/features/reach.js";
import { takesOf } from "../../src/features/takes.js";
import { parseModule } from "../../src/pipeline/parse.js";

const asks = (...names: readonly string[]): Asked => ({
  whole: false,
  all: false,
  names: new Set(names),
});
const ALL: Asked = { whole: false, all: true, names: new Set() };

const read = (code: string, file = "m.js"): ReturnType<typeof takesOf> => {
  const { program } = parseModule(file, code);
  return takesOf(program, reachOf(program, code));
};

/** The takes that count for what is asked of the module, `*` for every export of a source. */
const taken = (code: string, asked: Asked, file?: string): string[] =>
  read(code, file)
    .takes.filter((take) => reaches(take.reach, asked))
    .map((take) => `${take.source}#${take.name ?? "*"}`)
    .sort();

describe("reach of the takes of one module", () => {
  it("a named import", () => {
    const code = [
      `import { a, b, c, d, top } from "x";`,
      `import e from "y";`,
      `import { f as g } from "z";`,
      `import { q } from "w";`,
      `export { g as h };`,
      `top();`,
      `function lost() { a(); }`,
      `export function live() { return b(); }`,
      // A param with the letter of an import is not the import.
      `export function param(c) { return c; }`,
      `export const k = () => d() + e();`,
      // A \`case\` with no braces: the scope index cannot say what \`q\` after it means.
      `export function u(v) { switch (v) { case 1: let q = 1; return q; } return q; }`,
    ].join("\n");
    const types = [
      `import type { T } from "t";`,
      `import { type U } from "t";`,
      `export type { V } from "t";`,
      `export { type W } from "t";`,
      `export type * from "t";`,
      `import "bare";`,
    ].join("\n");
    expect([
      taken(code, asks()),
      taken(code, asks("live")),
      taken(code, asks("param")),
      taken(code, asks("k")),
      taken(code, asks("h")),
      taken(code, asks("u")),
      taken(code, ALL),
      read(types, "m.ts"),
    ]).toEqual([
      ["x#top"],
      ["x#b", "x#top"],
      ["x#top"],
      ["x#d", "x#top", "y#default"],
      ["x#top", "z#f"],
      ["w#q", "x#top"],
      ["w#q", "x#b", "x#d", "x#top", "y#default", "z#f"],
      { takes: [], stars: [] },
    ]);
  });

  it("takes of every export", () => {
    const code = [
      `import * as k from "space";`,
      `import * as dead from "unused";`,
      `export const a = () => k.x;`,
      `export const b = () => import("lazy");`,
      `export const c = () => require("required");`,
      `export * as ns from "spread";`,
      `export * from "starred";`,
      `export const v = 1;`,
    ].join("\n");
    // TypeScript's CommonJS form: the module is unread, its take always counts.
    const equals = `import r = require("equals");\nexport = 1;\n`;
    expect([
      taken(code, asks("v")),
      taken(code, asks("a")),
      taken(code, asks("b")),
      taken(code, asks("c")),
      taken(code, asks("ns")),
      taken(code, ALL),
      // An `export *` takes nothing of its own: it passes on what is asked.
      read(code).stars,
      taken(equals, asks(), "m.ts"),
    ]).toEqual([
      [],
      ["space#*"],
      ["lazy#*"],
      ["required#*"],
      ["spread#*"],
      ["lazy#*", "required#*", "space#*", "spread#*"],
      ["starred"],
      ["equals#*"],
    ]);
  });
});
