// Features a module declares (`features`, `kit.useFeature`): GwenApp checks them and lists them.
// Bad input (a rule with no `from`, a flag outside the form, a name no module owns) reaches the
// public API through tests/support/bad-input.js, as a JS module author may write it.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import { GWEN_ENGINE_FEATURES, type GwenConfigIssue } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import type { GwenModuleEntry } from "../src/types.js";
import { resolveGwenConfig } from "../src/config.js";
import { moduleWithFeaturesUnchecked, useFeatureUnchecked } from "./support/bad-input.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

const AUDIO_FLAG = "__GWEN_AUDIO_TIMESCALE__";

/**
 * The list of `app.features`, without the entries of the default modules. The first assertion fails
 * on an app that has no `features`.
 */
/** The default modules that declare a feature. */
const DEFAULTS = ["@gwenjs/core:tween", "@gwenjs/renderer-core"];

function listOf(app: GwenApp) {
  expect(app).toHaveProperty("features");
  return app.features.list().filter((entry) => !DEFAULTS.includes(entry.module));
}

/**
 * Writes `gwen.config.ts` (`extra`), loads it, lists `mods` as module values, runs `setupModules`
 * of `app`. Gives the thrown error, if any. The file keeps keys no type knows, as a user writes them.
 */
async function setupOn(
  app: GwenApp,
  mods: readonly GwenModuleEntry[],
  extra = "",
): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-module-features-"));
  dirs.push(dir);
  writeFileSync(
    join(dir, "gwen.config.ts"),
    `export default { localModulesDir: false, ${extra} };\n`,
  );
  try {
    const config = await resolveGwenConfig(dir);
    config.modules.push(...mods);
    await app.setupModules(config);
    return undefined;
  } catch (error) {
    return error;
  }
}

/** The issues of a config error. Fails the test when `error` is anything else. */
function configError(error: unknown, code: string): GwenAppConfigError | undefined {
  expect(error).toBeInstanceOf(GwenAppConfigError);
  if (!(error instanceof GwenAppConfigError)) return undefined;
  expect(error.code).toBe(code);
  return error;
}

function issuesOf(error: unknown, code: string): readonly GwenConfigIssue[] {
  return configError(error, code)?.issues ?? [];
}

const featured = (name: string, features: unknown) =>
  defineGwenModule(moduleWithFeaturesUnchecked(name, features));

const audioOwner = (name = "@gwenjs/audio") =>
  featured(name, [{ name: "audioTimeScale", flag: AUDIO_FLAG }]);

describe("module features", () => {
  it("M1 four modules give the list entries in module order", async () => {
    const rule = { import: "useTimeScale", from: "@gwenjs/audio" };
    const stackRule = { call: "defineScene", from: "@gwenjs/core", option: "overlay" };
    const app = new GwenApp();
    const error = await setupOn(app, [
      featured("@gwenjs/audio", [{ name: "audioTimeScale", flag: AUDIO_FLAG, uses: [rule] }]),
      featured("@acme/duck", [
        {
          name: "audioDuck",
          flag: "__GWEN_AUDIO_DUCK__",
          with: ["audioTimeScale"],
          packages: ["@acme/duck-core"],
        },
      ]),
      featured("@acme/stack", [{ name: "sceneStack", uses: [stackRule] }]),
      featured("@acme/history", ["sceneHistory"]),
    ]);
    expect(error).toBeUndefined();
    expect(listOf(app)).toStrictEqual([
      {
        name: "audioTimeScale",
        module: "@gwenjs/audio",
        required: false,
        flag: AUDIO_FLAG,
        uses: [rule],
        with: [],
        packages: [],
      },
      {
        name: "audioDuck",
        module: "@acme/duck",
        required: false,
        flag: "__GWEN_AUDIO_DUCK__",
        uses: [],
        with: ["audioTimeScale"],
        packages: ["@acme/duck-core"],
      },
      {
        name: "sceneStack",
        module: "@acme/stack",
        required: false,
        uses: [stackRule],
        with: [],
        packages: [],
      },
      {
        name: "sceneHistory",
        module: "@acme/history",
        required: true,
        uses: [],
        with: [],
        packages: [],
      },
    ]);
  });

  it("M1 zero features: a default app lists the default module features only", async () => {
    const app = new GwenApp();
    expect(app.features.list()).toStrictEqual([]);
    const error = await setupOn(app, [
      defineGwenModule({ meta: { name: "@acme/plain" }, setup() {} }),
    ]);
    expect(error).toBeUndefined();
    expect(app.features.list()).toStrictEqual([
      {
        name: "tweens",
        module: "@gwenjs/core:tween",
        required: false,
        flag: "__GWEN_TWEENS__",
        uses: [
          { import: "useTween", from: "@gwenjs/core/tween" },
          { import: "useSequence", from: "@gwenjs/core/tween" },
          { import: "useTween", from: "#gwen/tween" },
          { import: "useSequence", from: "#gwen/tween" },
          { service: "tween:manager" },
        ],
        with: [],
        packages: ["@gwenjs/core"],
      },
      {
        name: "saveStorage",
        module: "@gwenjs/renderer-core",
        required: false,
        flag: "__GWEN_SAVE_STORAGE__",
        uses: [
          { import: "useSave", from: "@gwenjs/core/store", what: "`useSave`" },
          { import: "useSave", from: "#gwen/store", what: "`useSave`" },
        ],
        with: [],
        packages: ["@gwenjs/core"],
      },
    ]);
  });

  it("M2 useFeature gives one required entry, none when unset, same list twice", async () => {
    const timed = defineGwenModule<{ slow?: boolean }>({
      meta: { name: "@acme/timed", configKey: "timed" },
      setup(options, gwen) {
        if (options["slow"] === true) useFeatureUnchecked(gwen, "audioTimeScale");
      },
    });
    const mods = [audioOwner(), timed];
    const slowMods = [audioOwner(), timed({ slow: true })];
    const required = (app: GwenApp) => listOf(app).filter((entry) => entry.required);

    const set = new GwenApp();
    expect(await setupOn(set, slowMods)).toBeUndefined();
    expect(required(set)).toStrictEqual([
      {
        name: "audioTimeScale",
        module: "@acme/timed",
        required: true,
        uses: [],
        with: [],
        packages: [],
      },
    ]);

    const unset = new GwenApp();
    expect(await setupOn(unset, mods)).toBeUndefined();
    expect(required(unset)).toStrictEqual([]);

    const first = [...listOf(set)];
    expect(await setupOn(set, slowMods)).toBeUndefined();
    expect(listOf(set)).toStrictEqual(first);
  });

  it("M3 two owners of one feature or flag give APP:CONFIG_CONFLICT", async () => {
    const sameFeature = await setupOn(new GwenApp(), [
      audioOwner("@gwenjs/audio"),
      audioOwner("@acme/audio"),
    ]);
    const error = configError(sameFeature, "APP:CONFIG_CONFLICT");
    expect(error?.message).toContain(
      `"audioTimeScale" (${AUDIO_FLAG}) declared by "@gwenjs/audio" and "@acme/audio"`,
    );

    const sameName = await setupOn(new GwenApp(), [
      audioOwner("@gwenjs/audio"),
      featured("@acme/audio", [{ name: "audioTimeScale", flag: "__GWEN_ACME_TIME__" }]),
    ]);
    expect(configError(sameName, "APP:CONFIG_CONFLICT")?.message).toContain(
      '"@gwenjs/audio" and "@acme/audio"',
    );

    const sameFlag = await setupOn(new GwenApp(), [
      featured("@gwenjs/audio", [{ name: "audioTimeScale", flag: AUDIO_FLAG }]),
      featured("@acme/audio", [{ name: "audioSpeed", flag: AUDIO_FLAG }]),
    ]);
    const flagError = configError(sameFlag, "APP:CONFIG_CONFLICT");
    expect(flagError?.message).toContain('"@gwenjs/audio" and "@acme/audio"');
  });

  it("M3 a flag for an engine feature gives APP:CONFIG_INVALID is an engine feature", async () => {
    const error = await setupOn(new GwenApp(), [
      featured("@acme/stack", [{ name: "sceneStack", flag: "__GWEN_SCENE_STACK__" }]),
    ]);
    const issues = issuesOf(error, "APP:CONFIG_INVALID");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.owner).toBe("@acme/stack");
    expect(error instanceof Error ? error.message : "").toContain(
      '"sceneStack" is an engine feature',
    );
  });

  it("M4 no from, dashed flag, unknown name give one issue each", async () => {
    const error = await setupOn(new GwenApp(), [
      featured("@acme/bad", [
        { name: "audioPitch", flag: "__GWEN_AUDIO_PITCH__", uses: [{ import: "usePitch" }] },
        { name: "audioTime", flag: "__GWEN_audio-time__" },
        "nope",
        { name: "audioPich", uses: [{ import: "usePitch", from: "@gwenjs/audio" }] },
      ]),
    ]);
    const issues = issuesOf(error, "APP:CONFIG_INVALID");
    expect(issues).toHaveLength(4);
    for (const issue of issues) expect(issue.owner).toBe("@acme/bad");
    const noFrom = issues.filter((issue) =>
      issue.expected.includes("uses: an array of { import, from }"),
    );
    expect(noFrom).toHaveLength(1);
    const dashed = issues.filter((issue) => issue.expected.includes('a flag "__GWEN_<NAME>__"'));
    expect(dashed).toHaveLength(1);
    expect(dashed[0]?.received).toContain("__GWEN_audio-time__");
    const unknown = issues.filter((issue) => issue.received.includes('"nope"'));
    expect(unknown).toHaveLength(1);
    for (const name of GWEN_ENGINE_FEATURES) expect(unknown[0]?.expected).toContain(`"${name}"`);
    expect(unknown[0]?.expected).toContain('"audioPitch"');
    const misspelled = issues.filter((issue) => issue.received.includes('"audioPich"'));
    expect(misspelled).toHaveLength(1);
    expect(misspelled[0]?.expected).toContain('"audioPitch"');
  });

  it("service rule accepted", async () => {
    const nav = (service: string) =>
      featured("@acme/nav", [{ name: "navMesh", flag: "__GWEN_NAV_MESH__", uses: [{ service }] }]);
    const app = new GwenApp();
    expect(await setupOn(app, [nav("navigation")])).toBeUndefined();
    const entry = listOf(app).find((feature) => feature.name === "navMesh");
    expect(entry?.uses).toEqual([{ service: "navigation" }]);

    const issues = issuesOf(await setupOn(new GwenApp(), [nav("")]), "APP:CONFIG_INVALID");
    expect(issues.map((issue) => issue.path)).toEqual(["@acme/nav.features.navMesh"]);
  });

  it("C1 C3 features.audioTimeScale false with and without the module", async () => {
    const withModule = await setupOn(
      new GwenApp(),
      [audioOwner()],
      "features: { audioTimeScale: false }",
    );
    expect(withModule).toBeUndefined();

    const without = await setupOn(new GwenApp(), [], "features: { audioTimeScale: false }");
    const found = issuesOf(without, "APP:CONFIG_INVALID").filter(
      (issue) => issue.path === "features.audioTimeScale",
    );
    expect(found).toHaveLength(1);
  });

  it("useFeature with an unknown name throws APP:CONFIG_INVALID", async () => {
    const caller = defineGwenModule({
      meta: { name: "@acme/caller" },
      setup(_options, gwen) {
        useFeatureUnchecked(gwen, "nope");
      },
    });
    const error = await setupOn(new GwenApp(), [caller, audioOwner()]);
    const thrown = configError(error, "APP:CONFIG_INVALID");
    const message = thrown?.message ?? "";
    expect(message).toContain("@acme/caller");
    expect(message).toContain('"nope"');
    for (const name of GWEN_ENGINE_FEATURES) expect(message).toContain(`"${name}"`);
    expect(message).toContain('"audioTimeScale"');
  });
});
