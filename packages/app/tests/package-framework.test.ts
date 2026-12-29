import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = fileURLToPath(new URL("../src/package-framework.ts", import.meta.url));
const packageJson = fileURLToPath(new URL("../package.json", import.meta.url));

describe("framework packages", () => {
  it("app dependencies", async () => {
    expect(existsSync(source)).toBe(true);
    const framework: unknown = await import(/* @vite-ignore */ source);
    const app: { dependencies: Record<string, string> } = JSON.parse(
      readFileSync(packageJson, "utf8"),
    );

    expect(framework).toHaveProperty("FRAMEWORK_PACKAGES", Object.keys(app.dependencies));
  });
});
