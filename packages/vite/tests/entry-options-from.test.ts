import { describe, expect, it } from "vitest";
import { generateEntryModule } from "../src/entry-gen.js";
import { entryResolvedFixture } from "./entry-resolved-fixture.js";

type Declarations = Parameters<typeof generateEntryModule>[1];

function entry(
  declarations: Declarations,
  profile: Parameters<typeof generateEntryModule>[4] = "release",
): string {
  return generateEntryModule(false, declarations, [], entryResolvedFixture, profile);
}

describe("generateEntryModule optionsFrom", () => {
  it("key form passes the config value or an empty object", () => {
    const code = entry([{ src: "@gwenjs/audio", optionsFrom: "audio" }]);
    expect(code).toContain('await engine.use(_gwenPlugin0(__gwenConfig["audio"] ?? {}));');
    const quoted = entry([{ src: "@gwenjs/audio", optionsFrom: 'a"b\\c' }]);
    expect(quoted).toContain(
      `await engine.use(_gwenPlugin0(__gwenConfig[${JSON.stringify('a"b\\c')}] ?? {}));`,
    );
  });

  it("map form escapes the field and the key and keeps __proto__ own", () => {
    const code = entry([
      {
        src: "@gwenjs/audio",
        optionsFrom: { size: "screenSize", "max-size": "cap" },
      },
    ]);
    expect(code).toContain(
      'await engine.use(_gwenPlugin0({ ["size"]: __gwenConfig["screenSize"], ["max-size"]: __gwenConfig["cap"] }));',
    );
    const own = entry([
      {
        src: "@gwenjs/audio",
        optionsFrom: Object.fromEntries([
          ["__proto__", "p"],
          ['a"b', 'k"q'],
        ]),
      },
    ]);
    expect(own).toContain(
      `await engine.use(_gwenPlugin0({ [${JSON.stringify("__proto__")}]: __gwenConfig["p"], [${JSON.stringify('a"b')}]: __gwenConfig[${JSON.stringify('k"q')}] }));`,
    );
  });

  it("a devOnly declaration reads its options from the config", () => {
    const key = entry([
      { src: "@gwenjs/dev", export: "DevTools", devOnly: true, optionsFrom: "dev" },
    ]);
    expect(key).toContain('await engine.use(_gwenMod0.DevTools(__gwenConfig["dev"] ?? {}));');
    const map = entry([{ src: "@gwenjs/dev", devOnly: true, optionsFrom: { size: "cap" } }]);
    expect(map).toContain(
      'await engine.use(_gwenMod0.default({ ["size"]: __gwenConfig["cap"] }));',
    );
  });

  it("the hot-accept code reads the options from the config", () => {
    const code = entry(
      [{ src: "@gwenjs/audio", export: "AudioPlugin", optionsFrom: "audio" }],
      "dev",
    );
    expect(code).toContain('let __gwenDecl0 = () => _gwenPlugin0(__gwenConfig["audio"] ?? {});');
    expect(code).toContain('(mod.AudioPlugin ?? mod.default)(__gwenConfig["audio"] ?? {})');
    const map = entry([{ src: "@gwenjs/audio", optionsFrom: { size: "cap" } }], "dev");
    expect(map).toContain(
      'let __gwenDecl0 = () => _gwenPlugin0({ ["size"]: __gwenConfig["cap"] });',
    );
    expect(map).toContain('(mod.default)({ ["size"]: __gwenConfig["cap"] })');
  });

  it("an optionsFrom declaration is installed between config and local plugins", () => {
    const code = generateEntryModule(
      false,
      [{ src: "@gwenjs/audio", optionsFrom: "k" }, { src: "@gwenjs/other" }],
      [],
      { ...entryResolvedFixture, plugins: [{ src: "@scope/cfg" }] },
    );
    const configPlugins = code.indexOf("engine.use(_gwenCfg0(");
    const declared = code.indexOf('engine.use(_gwenPlugin0(__gwenConfig["k"] ?? {}))');
    const second = code.indexOf("engine.use(_gwenPlugin1())");
    const local = code.indexOf("for (const factory of _localPlugins) await engine.use(factory());");
    expect(configPlugins).toBeGreaterThanOrEqual(0);
    expect(declared).toBeGreaterThan(configPlugins);
    expect(second).toBeGreaterThan(declared);
    expect(local).toBeGreaterThan(second);
  });
});
