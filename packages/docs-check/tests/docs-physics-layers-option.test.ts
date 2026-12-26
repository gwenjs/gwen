/** No physics page offers `layers` as a plugin or config option. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  ...["physics2d", "physics3d", "physics-core"].flatMap((name) => [
    `docs/api/${name}.md`,
    `docs/fr/api/${name}.md`,
  ]),
  "packages/physics-core/README.md",
];

/** The ways a page hands `layers` to a reader as an option. */
const OFFERS = [
  /options\.layers/,
  /(Physics[23]DConfig|PhysicsConfigBase)\.layers/,
  /\(\{\s*layers\b/,
  /^\s*layers\??:/,
  /^\|\s*`layers`\s*\|/,
  /`layers` (as|en) `Record/,
];

describe("physics pages", () => {
  it("no physics page offers the layers option", () => {
    const offered = PAGES.flatMap((file) =>
      readFileSync(path.join(repoRoot, file), "utf8")
        .split("\n")
        .flatMap((line, at) =>
          OFFERS.some((pattern) => pattern.test(line)) ? [`${file}:${at + 1} ${line}`] : [],
        ),
    );
    expect(offered).toEqual([]);
  });
});
