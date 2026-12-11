import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import * as bootstrap from "../src/bootstrap";
import * as hmr from "../src/hmr-entry";

const coreRoot = fileURLToPath(new URL("..", import.meta.url));

/** The names each entry of `public-api.snap.json` lists, values and types together. */
function listedNames(): Map<string, string[]> {
  const parsed: unknown = JSON.parse(readFileSync(`${coreRoot}public-api.snap.json`, "utf8"));
  const listed = new Map<string, string[]>();
  if (typeof parsed !== "object" || parsed === null) return listed;
  for (const [entry, groups] of Object.entries(parsed)) {
    const names: string[] = [];
    if (typeof groups === "object" && groups !== null) {
      for (const group of Object.values(groups)) {
        if (Array.isArray(group)) names.push(...group.map(String));
      }
    }
    listed.set(entry, names);
  }
  return listed;
}

it("no entry of @gwenjs/core exports detectCoreVariant", () => {
  const exporting = [...listedNames()]
    .filter(([, names]) => names.includes("detectCoreVariant"))
    .map(([entry]) => entry);
  expect({
    entries: exporting,
    bootstrap: "detectCoreVariant" in bootstrap,
    hmr: "detectCoreVariant" in hmr,
    detector: existsSync(`${coreRoot}src/utils/variant-detector.ts`),
    detectorTest: existsSync(`${coreRoot}tests/variant-detector.test.ts`),
  }).toEqual({
    entries: [],
    bootstrap: false,
    hmr: false,
    detector: false,
    detectorTest: false,
  });
});
