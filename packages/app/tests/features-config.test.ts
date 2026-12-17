// `features` of gwen.config.ts: a checked key. The file is read and `GwenApp.setupModules` runs on it.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { GwenConfigIssue } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { resolveGwenConfig } from "../src/config.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

/** Writes `gwen.config.ts` with `features`, loads it, runs `setupModules`. Gives the thrown error, if any. */
async function setupWith(features: string): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-features-config-"));
  dirs.push(dir);
  writeFileSync(
    join(dir, "gwen.config.ts"),
    `export default { modules: [], features: ${features} };\n`,
  );
  try {
    await new GwenApp().setupModules(await resolveGwenConfig(dir));
    return undefined;
  } catch (error) {
    return error;
  }
}

/** The issues of an `APP:CONFIG_INVALID` error. Fails the test when `error` is anything else. */
function issuesOf(error: unknown): readonly GwenConfigIssue[] {
  expect(error).toBeInstanceOf(GwenAppConfigError);
  if (!(error instanceof GwenAppConfigError)) return [];
  expect(error.code).toBe("APP:CONFIG_INVALID");
  return error.issues;
}

describe("gwen.config features", () => {
  it('C2 an unknown feature name names features.sceneHistry and lists "sceneHistory"', async () => {
    const error = await setupWith("{ sceneHistry: true }");
    const found = issuesOf(error).filter((issue) => issue.path === "features.sceneHistry");
    expect(found).toHaveLength(1);
    expect(found[0]?.expected).toContain('"sceneHistory"');
    expect(error instanceof Error ? error.message : "").toContain("features.sceneHistry");
  });

  it("C4 setupModules: a non-boolean value expects true or false", async () => {
    const found = issuesOf(await setupWith('{ sceneStack: "yes" }')).filter(
      (issue) => issue.path === "features.sceneStack",
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.expected).toBe("true or false");
  });

  it("C4 setupModules: features that is not an object expects an object of feature name to boolean", async () => {
    const found = issuesOf(await setupWith("3")).filter((issue) => issue.path === "features");
    expect(found).toHaveLength(1);
    expect(found[0]?.expected).toBe("an object of feature name to boolean");
  });

  it("setupModules: features empty object gives no issue", async () => {
    expect(await setupWith("{}")).toBeUndefined();
  });
});
