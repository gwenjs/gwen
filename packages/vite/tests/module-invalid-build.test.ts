/**
 * Tests @gwenjs/vite
 * A local module declared with the kit and invalid at runtime fails `vite build`, naming the field.
 */

import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build } from "./isolated-server.js";

const project = fileURLToPath(new URL("./fixtures/module-invalid/", import.meta.url));

describe("an invalid local module", () => {
  it("an invalid local module field fails the build with KIT:MODULE_INVALID as cause", async () => {
    const failure = await build({
      configFile: false,
      root: project,
      mode: "production",
      logLevel: "silent",
      plugins: gwen(),
      build: { write: false, minify: false },
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    const cause: unknown = failure instanceof Error ? failure.cause : undefined;
    expect([
      failure instanceof Error && "code" in failure ? failure.code : undefined,
      typeof cause === "object" && cause !== null && "code" in cause ? cause.code : undefined,
      typeof cause === "object" && cause !== null && "fields" in cause ? cause.fields : undefined,
      failure instanceof Error && failure.message.includes("meta.name"),
    ]).toEqual(["APP:MODULE_LOAD_FAILED", "KIT:MODULE_INVALID", ["meta.name"], true]);
  }, 120_000);
});
