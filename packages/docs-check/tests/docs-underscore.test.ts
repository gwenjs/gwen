import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isDirectory, isFile, repoRoot } from "../src/deprecated-walker.js";
import {
  ALLOWLIST,
  docsGuideFiles,
  fenceFieldHits,
  underscoreHits,
  underscoreTokens,
} from "../src/underscore-scan.js";

const SKIP_DIR = new Set(["superpowers", "node_modules", ".vitepress"]);

function walkDocs(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIR.has(name)) continue;
    const full = path.join(dir, name);
    if (isDirectory(full)) walkDocs(full, out);
    else if (name.endsWith(".md")) out.push(full);
  }
}

function guideFiles(): string[] {
  const out: string[] = [];
  walkDocs(path.join(repoRoot, "docs"), out);
  out.push(path.join(repoRoot, "CLAUDE.md"));
  const packages = path.join(repoRoot, "packages");
  for (const name of readdirSync(packages)) {
    const readme = path.join(packages, name, "README.md");
    if (isFile(readme)) out.push(readme);
  }
  return out;
}

describe("underscore fields in docs", () => {
  it("the scanner finds pool._plugin in a ts fence", () => {
    const markdown = ["```ts", "const x = pool._plugin", "```", ""].join("\n");
    expect(underscoreHits(markdown, "guide.md")).toEqual(["guide.md:2 pool._plugin"]);
  });

  it("the scanner finds engine.pool._plugin in a ts fence (chained receiver)", () => {
    const markdown = ["```ts", "const x = engine.pool._plugin", "```", ""].join("\n");
    expect(underscoreHits(markdown, "guide.md")).toEqual(["guide.md:2 pool._plugin"]);
  });

  it("the scanner finds state._x behind a this receiver", () => {
    const markdown = ["```ts", "const x = this.state._x", "```", ""].join("\n");
    expect(underscoreHits(markdown, "guide.md")).toEqual(["guide.md:2 state._x"]);
  });

  it("the scanner ignores this._x", () => {
    const markdown = ["```ts", "const x = this._x", "```", ""].join("\n");
    expect(underscoreHits(markdown, "guide.md")).toEqual([]);
  });

  it("the scanner finds _setViews() in inline code", () => {
    const markdown = "The XR plugin calls `_setViews()` each frame.\n";
    expect(underscoreHits(markdown, "guide.md")).toEqual(["guide.md:1 _setViews"]);
  });

  it("the scanner finds cam._setViews in a table cell", () => {
    const markdown = ["| Call | Effect |", "| --- | --- |", "| `cam._setViews` | views |", ""].join(
      "\n",
    );
    expect(underscoreHits(markdown, "guide.md")).toEqual(["guide.md:3 _setViews"]);
  });

  it("the scanner finds a bare _setViews in a ts comment", () => {
    const markdown = ["```ts", "const x = 1 // then _setViews runs", "```", ""].join("\n");
    expect(underscoreHits(markdown, "guide.md")).toEqual(["guide.md:2 _setViews"]);
  });

  it("the scanner ignores the _opts parameter of setup(_opts, gwen) in a fence", () => {
    const markdown = [
      "```ts",
      "const _seconds = 1",
      "setup(_opts, gwen) {}",
      "```",
      "Do not call `_setViews()`.",
      "",
    ].join("\n");
    expect(underscoreHits(markdown, "guide.md")).toEqual(["guide.md:5 _setViews"]);
  });

  it("the scanner ignores gwen_<name>_ptr() and transform_buffer_ptr()", () => {
    const markdown = "`gwen_<name>_ptr()` and `transform_buffer_ptr()` but not `_setViews()`.\n";
    expect(underscoreHits(markdown, "guide.md")).toEqual(["guide.md:1 _setViews"]);
  });

  it("the scanner ignores an allowlisted name", () => {
    const markdown = "`_bridge` is allowed, `_setViews()` is not.\n";
    expect(underscoreHits(markdown, "guide.md")).toEqual(["guide.md:1 _setViews"]);
  });

  it("the scanner flags _colorTint, _physState and _gwen_cache while _col, _phys and _gwen_c0 are allowed", () => {
    const markdown = [
      "`_col` `_phys` `_gwen_c0` `_gwen_c<N>`",
      "`_colorTint` `_physState` `_gwen_cache`",
      "",
    ].join("\n");
    expect(underscoreHits(markdown, "guide.md")).toEqual([
      "guide.md:2 _colorTint",
      "guide.md:2 _physState",
      "guide.md:2 _gwen_cache",
    ]);
  });

  it("the scanner reads the prose line that follows an empty fence", () => {
    const empty = ["```ts", "```", "Call `_setViews()`.", ""].join("\n");
    expect(underscoreHits(empty, "guide.md")).toEqual(["guide.md:3 _setViews"]);
    const blank = ["```ts", "", "```", "Call `_setViews()`.", ""].join("\n");
    expect(underscoreHits(blank, "guide.md")).toEqual(["guide.md:4 _setViews"]);
  });

  it("no docs fence reads or assigns an underscore field", () => {
    const hits = guideFiles().flatMap((file) =>
      fenceFieldHits(readFileSync(file, "utf8"), path.relative(repoRoot, file)),
    );
    expect(hits).toEqual([]);
  });

  it("no EN guide names an underscore field, call or comment name outside the allowlist", () => {
    const files = docsGuideFiles("en").map((file) => path.relative(repoRoot, file));
    expect(files).toContain("docs/essentials/cameras.md");
    expect(files.filter((file) => file.startsWith("docs/fr/"))).toEqual([]);
    const hits = docsGuideFiles("en").flatMap((file) =>
      underscoreHits(readFileSync(file, "utf8"), path.relative(repoRoot, file)),
    );
    expect(hits).toEqual([]);
  });

  it("no FR guide names an underscore field, call or comment name outside the allowlist", () => {
    const files = docsGuideFiles("fr").map((file) => path.relative(repoRoot, file));
    expect(files).toContain("docs/fr/essentials/cameras.md");
    const hits = docsGuideFiles("fr").flatMap((file) =>
      underscoreHits(readFileSync(file, "utf8"), path.relative(repoRoot, file)),
    );
    expect(hits).toEqual([]);
  });

  it("the allowlist holds the five permitted names, each with a reason and a hit", () => {
    expect(Object.keys(ALLOWLIST).sort()).toEqual([
      "_bridge",
      "_col",
      "_collision",
      "_gwen_c",
      "_phys",
    ]);
    for (const [name, reason] of Object.entries(ALLOWLIST)) {
      expect(reason.trim(), name).not.toBe("");
    }
    const seen = new Set<string>();
    for (const file of [...docsGuideFiles("en"), ...docsGuideFiles("fr")]) {
      for (const token of underscoreTokens(readFileSync(file, "utf8"), file)) {
        if (token.allowed) seen.add(/^_gwen_c\d*$/.test(token.text) ? "_gwen_c" : token.text);
      }
    }
    expect([...seen].sort()).toEqual(Object.keys(ALLOWLIST).sort());
  });
});
