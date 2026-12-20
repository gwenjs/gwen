import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import { GwenError } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";
import { loadModule } from "../src/module-import.js";
import type { GwenModuleEntry } from "../src/types.js";

const see = (code: string): string =>
  `See https://gwenjs.github.io/gwen/api/errors#${code.toLowerCase().replace(/[:_]/g, "-")} (${code})`;

function moduleOf(name: string, setup: () => void) {
  return defineGwenModule({ meta: { name }, setup });
}

function fail(error: Error): never {
  throw error;
}

/** The error `setupModules` throws for a module value. */
async function thrown(entry: GwenModuleEntry): Promise<GwenError> {
  const caught: unknown = await new GwenApp()
    .setupModules(resolveLoadedConfig({ modules: [entry] }))
    .catch((err: unknown) => err);
  expect(caught).toBeInstanceOf(GwenError);
  if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
  return caught;
}

/** The error `loadModule` throws for a package name, loaded from `root`. */
async function thrownLoad(name: string, root?: string): Promise<GwenError> {
  const caught: unknown = await loadModule(name, undefined, undefined, root).catch(
    (err: unknown) => err,
  );
  expect(caught).toBeInstanceOf(GwenError);
  if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
  return caught;
}

it.each([["setup rejection", "@test/blows"]] as const)("%s", async (_label, name) => {
  const cause = new Error("setup blew up");
  const caught = await thrown(moduleOf(name, () => fail(cause)));
  const msg = caught.message.split("\n");
  const head = `[GWEN] Module "${name}" setup() threw: ${cause.message}.`;
  expect([msg[0], msg.at(-1), caught.code, caught.cause]).toEqual([
    head,
    see("APP:MODULE_SETUP_FAILED"),
    "APP:MODULE_SETUP_FAILED",
    cause,
  ]);
});

it("missing package renders one [GWEN], a Fix line, and one See line", async () => {
  const name = "@gwenjs/not-a-real-package-p64";
  const caught = await thrownLoad(name);
  const err = caught.cause;
  expect(err).toBeInstanceOf(Error);
  if (!(err instanceof Error)) return;
  const detail = /[.?!]$/.test(err.message) ? err.message : `${err.message}.`;
  const fix = __GWEN_DEV__ ? `\nFix: run 'gwen add ${name}' to install it.` : "";
  expect(caught.message).toBe(
    `[GWEN] Failed to load module "${name}". Check that the package is installed and the name is spelled correctly. Cause: ${detail}${fix}\n${see("APP:MODULE_LOAD_FAILED")}`,
  );
});
it("evaluated module throw has no install Fix line", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-p64-"));
  const name = "eval-blow";
  try {
    const pkg = join(dir, "node_modules", name);
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ name, type: "module", exports: { "./module": "./blow.mjs" } }),
    );
    writeFileSync(join(pkg, "blow.mjs"), "throw new Error('eval blew');\n");
    const caught = await thrownLoad(name, dir);
    const cause = caught.cause;
    expect(cause instanceof Error ? cause.message : "").toBe("eval blew");
    expect(caught.message).toBe(
      `[GWEN] Failed to load module "${name}". Check that the package is installed and the name is spelled correctly. Cause: eval blew.\n${see("APP:MODULE_LOAD_FAILED")}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("a GwenError from setup() keeps one [GWEN], one See line, and the cause", async () => {
  const name = "@test/grammar-cause";
  const inner = new GwenError("SCHEMA:INVALID_CONFIG", "plugins must be an array.", {});
  const caught = await thrown(moduleOf(name, () => fail(inner)));
  expect(caught.message).toBe(
    `[GWEN] Module "${name}" setup() threw: plugins must be an array.\n${see("APP:MODULE_SETUP_FAILED")}`,
  );
  expect([caught.cause, caught.code]).toEqual([inner, "APP:MODULE_SETUP_FAILED"]);
});

it("an invalid module export throws KIT:MODULE_INVALID without a tag", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-p648-"));
  const name = "no-setup";
  try {
    const pkg = join(dir, "node_modules", name);
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ name, type: "module", exports: { "./module": "./blow.mjs" } }),
    );
    writeFileSync(join(pkg, "blow.mjs"), "export default { meta: { name: 'no-setup' } };\n");
    const caught = await thrownLoad(name, dir);
    const fix = __GWEN_DEV__
      ? "\nFix: Give the module a non-empty meta.name and a setup function, or build it with defineGwenModule from @gwenjs/kit."
      : "";
    expect(caught.code).toBe("KIT:MODULE_INVALID");
    expect(caught.message).toBe(
      `[defineGwenModule()] Module "no-setup" is invalid: setup.${fix}\n${see("KIT:MODULE_INVALID")}`,
    );
    expect(caught.message.includes("[GWEN] [GWEN]")).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
