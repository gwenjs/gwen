import assert from "node:assert/strict";
import test from "node:test";

const loaded = await import("./arch-spread.mjs").catch(() => null);
const wrong = {
  productionUnits: ["missing"],
  productionFiles: -1,
  rustAndTypeScript: true,
  contractFiles: -1,
  generatedFiles: -1,
};
const spread = loaded?.spread ?? (() => wrong);
const undeclared = loaded?.undeclared ?? (() => ["missing"]);
const blastRadius = loaded?.blastRadius ?? (() => null);

const map = {
  units: [
    { id: "pkg.a", kind: "package", path: "packages/a", role: "contract" },
    { id: "crate.b", kind: "crate", path: "crates/b", role: "core" },
  ],
};

test("spread counts five figures over a crate and a contract package", () => {
  assert.deepEqual(
    spread(
      map,
      ["crates/b/src/lib.rs", "packages/a/src/index.ts", "packages/a/src/tests/nested.ts"],
      [],
    ),
    {
      productionUnits: ["crate.b", "pkg.a"],
      productionFiles: 3,
      rustAndTypeScript: true,
      contractFiles: 2,
      generatedFiles: 0,
    },
  );
});

test("spread of one unit kind leaves rustAndTypeScript false", () => {
  assert.equal(spread(map, ["crates/b/src/lib.rs"], []).rustAndTypeScript, false);
  assert.equal(spread(map, ["packages/a/src/index.ts"], []).rustAndTypeScript, false);
});

test("spread of an empty list is five zeros", () => {
  assert.deepEqual(spread(map, [], []), {
    productionUnits: [],
    productionFiles: 0,
    rustAndTypeScript: false,
    contractFiles: 0,
    generatedFiles: 0,
  });
});

test("spread of only test, docs and generated paths counts no production", () => {
  assert.deepEqual(
    spread(
      map,
      [
        "packages/a/tests/a.ts",
        "packages/a/bench/b.ts",
        "packages/a/README.md",
        "packages/a/docs/guide.md",
        "packages/a/src/a.test.ts",
        "crates/b/tests/t.rs",
        "docs/guide.md",
        "packages/a/src/gen.ts",
      ],
      ["packages/a/src/gen.ts"],
    ),
    {
      productionUnits: [],
      productionFiles: 0,
      rustAndTypeScript: false,
      contractFiles: 0,
      generatedFiles: 1,
    },
  );
});

test("undeclared is empty when spread matches the declaration", () => {
  assert.deepEqual(undeclared({ productionUnits: ["crate.b", "pkg.a"] }, ["pkg.a", "crate.b"]), []);
});

test("undeclared ignores a declared unit that is not touched", () => {
  assert.deepEqual(undeclared({ productionUnits: ["pkg.a"] }, ["pkg.a", "crate.b"]), []);
});

test("blastRadius keeps only the unit id of an item with free text", () => {
  const parsed = blastRadius("## Blast radius\n\n- `x.id` free text\n");
  assert.deepEqual(parsed?.units, ["x.id"]);
});

test("blastRadius reads None. as an empty list, not as a missing section", () => {
  const parsed = blastRadius("## Blast radius\n\nNone.\n");
  assert.equal(parsed === null, false);
  assert.deepEqual(parsed.units, []);
});

test("undeclared is empty for None. when no unit is touched", () => {
  const parsed = blastRadius("## Blast radius\n\nNone.\n");
  assert.deepEqual(parsed, { units: [] });
  assert.deepEqual(undeclared({ productionUnits: [] }, parsed.units), []);
});

test("undeclared lists the touched unit when the section is None.", () => {
  const parsed = blastRadius("## Blast radius\n\nNone.\n");
  assert.equal(parsed === null, false);
  assert.deepEqual(undeclared({ productionUnits: ["pkg.a"] }, parsed.units), ["pkg.a"]);
});
