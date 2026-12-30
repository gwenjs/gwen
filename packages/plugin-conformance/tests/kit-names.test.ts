/** The names of a kit: each one that a game shares needs `<gwen.hookNamespace>:`. */
import { describe, expect, it } from "vitest";
import type { CheckPluginPackageOptions, ConformanceReport } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  readPackageText,
  setHookNamespace,
  SLOW_TEST_MS,
  writeDeep,
} from "./helpers/fixture.js";
import { check, openKit } from "./helpers/kit-fixture.js";

/** The clean kit of the namespace `platformer`, with `lines` in `src/a.ts`. */
async function plant(...lines: string[]): Promise<string> {
  const root = await openKit();
  await setHookNamespace(root, "platformer");
  await writeSource(root, ...lines);
  return root;
}

async function writeSource(root: string, ...lines: string[]): Promise<void> {
  await writeDeep(root, "src/a.ts", `${lines.join("\n")}\n`);
}

function namesOf(report: ConformanceReport) {
  return report.findings.filter((finding) => {
    const code: string = finding.code;
    return code === "CONFORMANCE:KIT_NAME";
  });
}

type Refusal = readonly [message: string, hint: string];

/** Profile kit ran `kit-names`, and its findings are `expected`, in report order. */
async function expectRefused(root: string, expected: readonly Refusal[]): Promise<void> {
  const report = await check(root);
  expect(namesOf(report).map(({ message, hint }) => [message, hint])).toEqual(expected);
  expect(report.checks).toContain("kit-names");
}

const told = (kind: string, name: string, at: string): string =>
  `${kind} "${name}" in ${at} has no prefix "platformer:"`;
const fix = (name: string): string => `Name it "platformer:${name}".`;
const row = (kind: string, name: string, line: number, hint = name) =>
  [told(kind, name, `src/a.ts:${line}`), fix(hint)] as const;

describe("kit-names", { timeout: SLOW_TEST_MS * 2 }, () => {
  it("an actor with no prefix", async () => {
    const root = await plant(
      'import { defineActor } from "#gwen/actor";',
      "",
      'export const Hero = defineActor("hero", () => ({}));',
      'export const Named = defineActor("platformer:hero", () => ({}));',
    );
    const report = await check(root);
    expect(namesOf(report)).toEqual([
      {
        code: "CONFORMANCE:KIT_NAME",
        message: told("actor", "hero", "src/a.ts:3"),
        hint: fix("hero"),
        file: "src/a.ts",
        line: 3,
      },
    ]);
    expect(report.checks).toContain("kit-names");
  });

  it("any define function with no prefix", async () => {
    const root = await plant(
      'import { defineScene, defineStore, defineSystem } from "@gwenjs/core";',
      'import { defineAction, defineInputContext } from "@gwenjs/input";',
      'import { defineComponent } from "#gwen/core";',
      'import { defineWidget } from "#gwen/widget";',
      'defineStore("score", () => ({}));',
      'defineScene("level", () => {});',
      'defineSystem("gravity", () => {});',
      'defineInputContext("controls", {});',
      'defineAction("jump", { type: "button" });',
      'defineComponent({ name: "health", schema: {} });',
      "defineWidget(`bar`);",
    );
    await expectRefused(root, [
      row("store", "score", 5),
      row("scene", "level", 6),
      row("system", "gravity", 7),
      row("inputContext", "controls", 8),
      row("action", "jump", 9),
      row("component", "health", 10),
      row("widget", "bar", 11),
    ]);
  });

  it("the name a factory returns", async () => {
    const root = await plant(
      'import { definePlugin } from "@gwenjs/kit/plugin";',
      'import { defineRendererService } from "@gwenjs/renderer-core";',
      'definePlugin(() => ({ name: "other", setup() {} }));',
      'definePlugin({ provides: [] }, () => ({ name: "platformer", setup() {} }));',
      "definePlugin({ options: { defaults: {} } }, (options) => {",
      '  const inner = () => { return { name: "inner" }; };',
      '  if (options) return { name: "platformer:x", setup: inner };',
      '  return { name: "second", setup() {} };',
      "});",
      'definePlugin(function () { return { name: "third" } satisfies object; });',
      'defineRendererService(() => ({ name: "platformer" }));',
      'defineRendererService(() => ({ name: "platformer:html" }));',
      'defineRendererService(() => { return { name: "html" }; });',
    );
    await expectRefused(root, [
      row("plugin", "other", 3),
      row("plugin", "second", 8),
      row("plugin", "third", 10),
      row("rendererService", "platformer", 11, "<name>"),
      row("rendererService", "html", 13),
    ]);
  });

  it("what is read as a name", async () => {
    const root = await plant(
      'import { defineActor as actor } from "#gwen/actor";',
      'import * as core from "@gwenjs/core";',
      'import { defineCollisions, definePhysicsModule, definePrefab } from "@gwenjs/physics2d";',
      'import { defineGwenModule } from "@gwenjs/kit/module";',
      'import { defineAsset } from "@gwenjs/assets";',
      'import { defineThing as external } from "lib-plugin";',
      "function defineThing(name: string) { return name; }",
      'const key = "x";',
      'actor("alias", () => ({}));',
      'core.defineStore("space", () => ({}));',
      'defineThing("local");',
      'external("foreign");',
      "core.defineStore(key, () => ({}));",
      "core.defineStore(`of-${key}`, () => ({}));",
      'definePrefab("prefab");',
      'defineCollisions({ name: "layer" });',
      'definePhysicsModule({ name: "physics" });',
      'defineGwenModule({ name: "module" });',
      'defineAsset("image", "a.png");',
      'export function shadowed(actor: (name: string) => void) { actor("parameter"); }',
    );
    const test = 'import { defineActor } from "#gwen/actor";\ndefineActor("test", () => ({}));\n';
    await writeDeep(root, "src/a.test.ts", test);
    await writeDeep(root, "src/__tests__/b.ts", test);
    await expectRefused(root, [row("actor", "alias", 9), row("store", "space", 10)]);
  });

  it("the edges of the prefix", async () => {
    const root = await plant(
      'import { defineActor } from "#gwen/actor";',
      'import { definePlugin } from "@gwenjs/kit/plugin";',
      'defineActor("platformerx:hero", () => ({}));',
      'defineActor("platformer:", () => ({}));',
      'defineActor("platformer", () => ({}));',
      'defineActor("", () => ({}));',
      'defineActor("kit:a:b", () => ({}));',
      'defineActor("platformer:a", () => ({}));',
      'definePlugin(() => ({ name: "platformer:" }));',
    );
    await expectRefused(root, [
      row("actor", "platformerx:hero", 3, "hero"),
      row("actor", "platformer:", 4, "<name>"),
      row("actor", "platformer", 5, "<name>"),
      row("actor", "", 6, "<name>"),
      row("actor", "kit:a:b", 7, "a:b"),
      row("plugin", "platformer:", 9, "<name>"),
    ]);
  });

  it("a service key of engine.provide", async () => {
    const root = await plant(
      'import { definePlugin } from "@gwenjs/kit/plugin";',
      'export const install = (engine) => engine.provide("thing", 1);',
      'definePlugin(() => ({ name: "platformer", setup(host) { host.provide("other", 1); } }));',
      'export const plugin = { setup: (app) => app.provide("arrow", 1) };',
      'export const ok = { setup(host) { host.provide("platformer:ok", 1); } };',
      'export const not = (registry) => registry.provide("elsewhere", 1);',
    );
    await expectRefused(root, [
      row("service", "thing", 2),
      row("service", "other", 3),
      row("service", "arrow", 4),
    ]);
  });

  it("a setup written as a function or a variable", async () => {
    const root = await plant(
      'import { definePlugin } from "@gwenjs/kit/plugin";',
      'function setup(host) { host.provide("declared", 1); }',
      'definePlugin(() => ({ name: "platformer", setup }));',
      'export function a() { const setup = (app) => app.provide("arrow", 1); return setup; }',
      'export function b() { const setup = function (app) { app.provide("written", 1); }; return setup; }',
      'export function c() { function setup(host) { host.provide("platformer:ok", 1); } return setup; }',
      'export const teardown = (registry) => registry.provide("elsewhere", 1);',
      'export function connect(hub) { hub.provide("elsewhere", 1); }',
    );
    await expectRefused(root, [
      row("service", "declared", 2),
      row("service", "arrow", 4),
      row("service", "written", 5),
    ]);
  });

  it("a plugin object from a variable or a condition", async () => {
    const root = await plant(
      'import { definePlugin } from "@gwenjs/kit/plugin";',
      'import { defineRendererService } from "@gwenjs/renderer-core";',
      'const plugin = { name: "top", setup() {} };',
      "definePlugin((o) => { if (o) return plugin; return plugin; });",
      "definePlugin(() => plugin);",
      'definePlugin(() => { const local = { name: "local" } satisfies object; return local; });',
      'definePlugin((o) => (o ? { name: "yes" } : { name: "no" }));',
      'defineRendererService((o) => { const a = { name: "first" }; return o ? a : { name: "platformer:b" }; });',
      'const hidden = { name: "hidden" };',
      "definePlugin((hidden) => hidden);",
      'definePlugin(() => { let changing = { name: "changing" }; return changing; });',
      "const loop = loop;",
      "definePlugin(() => loop);",
    );
    await expectRefused(root, [
      row("plugin", "top", 3),
      row("plugin", "local", 6),
      row("plugin", "no", 7),
      row("plugin", "yes", 7),
      row("rendererService", "first", 8),
    ]);
  });

  it("the name and provides of addPlugin", async () => {
    const root = await plant(
      "export function setup(options, kit) {",
      '  kit.addPlugin({ name: "platformer", provides: ["platformer:settings"] });',
      "  kit.addPlugin({",
      '    name: "other",',
      '    provides: ["a", "platformer:b", "platformer"],',
      "  });",
      "}",
    );
    await expectRefused(root, [
      row("plugin", "other", 4),
      row("service", "a", 5),
      row("service", "platformer", 5, "<name>"),
    ]);
  });

  it("a key of gwen.provides", async () => {
    const root = await plant("export {};");
    await editManifest(root, (manifest) => {
      const provides = ["platformer:settings", "thing"];
      manifest.gwen = Object.assign({ type: "kit", hookNamespace: "platformer" }, { provides });
    });
    const lines = (await readPackageText(root)).split("\n");
    const line = lines.findIndex((each) => each.trim() === '"thing"') + 1;
    const report = await check(root);
    expect(namesOf(report).map(({ message, file, line }) => [message, file, line])).toEqual([
      [told("service", "thing", `package.json:${line}`), "package.json", line],
    ]);
    expect(report.checks).toContain("kit-names");
  });

  it("a kit with no hook namespace", async () => {
    const root = await openKit();
    const actor = [
      'import { defineActor } from "#gwen/actor";',
      'defineActor("platformer:hero", () => ({}));',
    ];
    await writeSource(root, ...actor);
    const missing = [
      "gwen.hookNamespace of @fixture/good-plugin is missing, so the names of the kit have no prefix",
      'Set gwen.hookNamespace in package.json, for example "myplug".',
    ] as const;
    await expectRefused(root, [missing]);
    expect(namesOf(await check(root)).map(({ file, line }) => [file, line])).toEqual([
      ["package.json", 1],
    ]);

    for (const hook of [
      'declare module "@gwenjs/schema" { interface GwenRuntimeHooks { "a:b"(): void } }',
      'emit("a:b");',
    ]) {
      await writeSource(root, ...actor, hook);
      const report = await check(root);
      const codes: string[] = report.findings.map((finding) => finding.code);
      expect(codes).toContain("CONFORMANCE:HOOK_NAMESPACE_INVALID");
      expect(namesOf(report)).toEqual([]);
    }

    await writeSource(root, ...actor);
    await setHookNamespace(root, "Bad Value");
    await expectRefused(root, []);

    await setHookNamespace(root, undefined);
    await writeSource(root, "export {};");
    await expectRefused(root, []);
  });

  it("only profile kit reads the names", async () => {
    const root = await plant(
      'import { defineActor } from "#gwen/actor";',
      'defineActor("hero", () => ({}));',
    );
    await expectRefused(root, [row("actor", "hero", 2)]);
    const others: CheckPluginPackageOptions["profile"][] = ["plugin", "package", "framework"];
    for (const profile of others) {
      const report = await check(root, profile);
      expect(report.checks).not.toContain("kit-names");
      expect(namesOf(report)).toEqual([]);
    }
  });
});
