/**
 * The async-context transform adds `asyncContext` from `@gwenjs/core/bootstrap`, and only once.
 */

import { expect, it } from "vitest";
import { BUILT_IN_UNITS } from "../../src/pipeline/registry.js";
import { runPipeline } from "./helpers.js";

const HELPER = 'import { asyncContext as __asyncContext } from "@gwenjs/core/bootstrap";';

const PLAIN = [
  'import { onEnter } from "@gwenjs/core/scene";',
  "",
  "onEnter(async () => {",
  "  await load();",
  "});",
  "",
].join("\n");

const WITH_HELPER = `${HELPER}\n${PLAIN}`;

async function transformed(source: string): Promise<string> {
  const result = await runPipeline(source, { id: "/src/handler.ts", units: BUILT_IN_UNITS });
  if (result === null) throw new Error("pipeline returned null");
  return result.code;
}

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

it("imports asyncContext only for an await", async () => {
  const plain = await transformed(PLAIN);
  expect(count(plain, HELPER)).toBe(1);
  expect(plain).not.toContain("@gwenjs/core/internal");
  const bound = await transformed(WITH_HELPER);
  expect(count(bound, "__asyncContext }")).toBe(1);
  expect(count(bound, HELPER)).toBe(1);
  const none = PLAIN.replace("await load();", "load();");
  expect(await runPipeline(none, { id: "/src/handler.ts", units: BUILT_IN_UNITS })).toBeNull();
});
