import { expect, it } from "vitest";
import { defineGwenModule, type GwenModule } from "@gwenjs/kit/module";
import { GwenError, type GwenKit } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";
import { addPluginUnchecked } from "./support/bad-input.js";

const NAME = "@test/options-from";

class Settings {
  size = "key";
}

function addUnknown(gwen: GwenKit, value: unknown): void {
  addPluginUnchecked(gwen, value);
}

async function run(setup: GwenModule["setup"]): Promise<{ app: GwenApp; caught: unknown }> {
  const mod = defineGwenModule({ meta: { name: NAME }, setup });
  const app = new GwenApp();
  const caught = await app
    .setupModules(resolveLoadedConfig({ modules: [NAME] }), (name) =>
      name === NAME ? Promise.resolve(mod) : Promise.reject(new Error(`unknown module ${name}`)),
    )
    .then(
      () => undefined,
      (error: unknown) => error,
    );
  return { app, caught };
}

function declarationError(caught: unknown): GwenError {
  expect(caught).toBeInstanceOf(GwenError);
  if (!(caught instanceof GwenError)) throw new Error("expected GwenError");
  expect(caught.code).toBe("APP:MODULE_SETUP_FAILED");
  expect(caught.cause).toBeInstanceOf(GwenError);
  if (!(caught.cause instanceof GwenError)) throw new Error("expected a GwenError cause");
  return caught.cause;
}

function stored(app: GwenApp, src: string): Record<string, unknown> | undefined {
  const row = app.pluginDeclarations.find((item) => item.src === src);
  return row === undefined ? undefined : { ...row };
}

it("stores both forms and drops an explicit undefined", async () => {
  const { app, caught } = await run((_opts, gwen) => {
    gwen.addPlugin({ src: "@test/key", export: "Key", optionsFrom: "screen" });
    gwen.addPlugin({ src: "@test/map", optionsFrom: { size: "screenSize", "max-size": "cap" } });
    addUnknown(gwen, { src: "@test/no-from", optionsFrom: undefined });
    addUnknown(gwen, { src: "@test/opts-no-from", options: { a: 1 }, optionsFrom: undefined });
    addUnknown(gwen, { src: "@test/no-opts-from", options: undefined, optionsFrom: "screen" });
  });
  expect(caught).toBeUndefined();
  expect(stored(app, "@test/key")).toEqual({
    src: "@test/key",
    export: "Key",
    optionsFrom: "screen",
  });
  expect(stored(app, "@test/map")).toEqual({
    src: "@test/map",
    optionsFrom: { size: "screenSize", "max-size": "cap" },
  });
  expect(Object.keys(stored(app, "@test/no-from") ?? {})).toEqual(["src"]);
  expect(Object.keys(stored(app, "@test/opts-no-from") ?? {})).toEqual(["src", "options"]);
  expect(Object.keys(stored(app, "@test/no-opts-from") ?? {})).toEqual(["src", "optionsFrom"]);
  expect(stored(app, "@test/no-from")).toEqual({ src: "@test/no-from" });
  expect(stored(app, "@test/opts-no-from")).toEqual({
    src: "@test/opts-no-from",
    options: { a: 1 },
  });
  expect(stored(app, "@test/no-opts-from")).toEqual({
    src: "@test/no-opts-from",
    optionsFrom: "screen",
  });
});

it("refuses options together with optionsFrom", async () => {
  const { caught } = await run((_opts, gwen) => {
    gwen.addPlugin({ src: "@test/both", options: { a: 1 }, optionsFrom: "screen" });
  });
  const cause = declarationError(caught);
  expect(cause.code).toBe("APP:PLUGIN_NOT_DECLARATIVE");
  expect(cause.message).toContain(
    'Plugin declaration "@test/both" has both options and optionsFrom.',
  );
});

it("refuses an optionsFrom that is not a key or a map of keys", async () => {
  const invalid: ReadonlyArray<readonly [string, unknown]> = [
    ["empty string", ""],
    ["empty map", {}],
    ["empty field value", { size: "" }],
    ["non-string field value", { size: 1 }],
    ["nested object value", { size: { key: "k" } }],
    ["null field value", { size: null }],
    ["boolean field value", { size: true }],
    ["number", 1],
    ["boolean", false],
    ["null", null],
    ["array", ["screen"]],
    ["empty array", []],
    ["Map", new Map([["size", "key"]])],
    ["class instance", new Settings()],
  ];
  for (const [label, optionsFrom] of invalid) {
    const { app, caught } = await run((_opts, gwen) => {
      addUnknown(gwen, { src: "@test/bad-from", optionsFrom });
    });
    const cause = declarationError(caught);
    expect([label, cause.code]).toEqual([label, "APP:PLUGIN_NOT_DECLARATIVE"]);
    expect([label, cause.message]).toEqual([
      label,
      expect.stringContaining(
        'Plugin declaration "@test/bad-from" has an optionsFrom that is not a non-empty string or a map of non-empty strings.',
      ),
    ]);
    expect(stored(app, "@test/bad-from")).toBeUndefined();
  }
});
