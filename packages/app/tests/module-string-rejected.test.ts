/**
 * @file `modules` holds module values only: a name, a tuple or any other entry is refused with the
 * text that says how to write the module value, and a `configKey` section is an unknown key.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import { formatReceived, type GwenConfigIssue } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { resolveGwenConfig, resolveLoadedConfig } from "../src/config.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { configWithModulesUnchecked } from "./support/bad-input.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "gwen-string-rejected-"));
  dirs.push(dir);
  return dir;
}

/** The issues of the `APP:CONFIG_INVALID` a call throws, none when it does not throw. */
function issuesOf(error: unknown): readonly GwenConfigIssue[] {
  return error instanceof GwenAppConfigError && error.code === "APP:CONFIG_INVALID"
    ? error.issues
    : [];
}

function resolveIssues(modules: unknown): readonly GwenConfigIssue[] {
  try {
    resolveLoadedConfig(configWithModulesUnchecked(modules));
    return [];
  } catch (error) {
    return issuesOf(error);
  }
}

const nameText = (path: string): string =>
  `a module value: import x from "${path}", then list x or x({ ... })`;
const valueText = 'a module value: import it from "<pkg>/module", then list it or its call';

function issue(path: string, expected: string, entry: unknown): GwenConfigIssue {
  return { path, expected, received: formatReceived(entry), owner: "@gwenjs/app" };
}

describe("modules refuses what is not a module value", () => {
  it("string issue", () => {
    expect(resolveIssues(["@a/b"])).toEqual([issue("modules.0", nameText("@a/b/module"), "@a/b")]);
  });

  it("slash module issue", () => {
    const name = "@gwenjs/core/tween/module";
    expect(resolveIssues([name])).toEqual([issue("modules.0", nameText(name), name)]);
  });

  it("relative issue", () => {
    expect(resolveIssues(["./x/mod"])).toEqual([
      issue("modules.0", nameText("./x/mod"), "./x/mod"),
    ]);
  });

  it("JS config tuple issue", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "gwen.config.ts"), 'export default { modules: [["@a/b", {}]] };\n');
    const error = await resolveGwenConfig(dir).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(issuesOf(error)).toEqual([issue("modules.0", nameText("@a/b/module"), ["@a/b", {}])]);
  });

  it("odd tuple issue", () => {
    expect(resolveIssues([[1, {}]])).toEqual([issue("modules.0", valueText, [1, {}])]);
  });

  it("plain object issue", () => {
    const entry = { meta: { name: "x" }, setup() {} };
    expect(resolveIssues([entry])).toEqual([issue("modules.0", valueText, entry)]);
  });

  it("function issue", () => {
    const entry = () => 1;
    expect(resolveIssues([entry])).toEqual([issue("modules.0", valueText, entry)]);
  });

  it("non-array issue", () => {
    expect(resolveIssues("x")).toEqual([issue("modules", "an array of module values", "x")]);
  });

  it("index 2 issue", () => {
    const first = defineGwenModule({ meta: { name: "@test/first" }, setup() {} });
    const second = defineGwenModule({ meta: { name: "@test/second" }, setup() {} });
    expect(resolveIssues([first, second({}), "@a/b"])).toEqual([
      issue("modules.2", nameText("@a/b/module"), "@a/b"),
    ]);
  });
});

describe("a configKey section is an unknown key", () => {
  it("section is the only issue", async () => {
    let setups = 0;
    const widget = defineGwenModule<{ level: number }>({
      meta: { name: "@test/widget", configKey: "widget" },
      defaults: { level: 0 },
      setup() {
        setups += 1;
      },
    });
    const config = resolveLoadedConfig({ modules: [widget({ level: 1 })], localModulesDir: false });
    const withSection = { ...config, widget: {} };
    const error = await new GwenApp().setupModules(withSection).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(issuesOf(error)).toEqual([
      {
        path: "widget",
        expected: "a known top-level key",
        received: formatReceived({}),
        owner: "@gwenjs/app",
      },
    ]);
    expect(setups).toBe(0);
  });

  it("local section refused, value runs once", async () => {
    const root = tempDir();
    const file = join(root, "src/modules/widget.ts");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      'export default { meta: { name: "@test/widget", configKey: "widget" }, setup() {} };\n',
    );
    const local = await new GwenApp()
      .setupModules(
        Object.assign(resolveLoadedConfig({ modules: [] }), { widget: { level: 3 } }),
        undefined,
        {
          root,
        },
      )
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect(issuesOf(local)).toEqual([
      {
        path: "widget",
        expected: "a known top-level key",
        received: formatReceived({ level: 3 }),
        owner: "@gwenjs/app",
      },
    ]);

    const events: unknown[] = [];
    const widget = defineGwenModule<{ level: number }>({
      meta: { name: "@test/widget" },
      defaults: { level: 0 },
      setup(options) {
        events.push({ ...options });
      },
    });
    await new GwenApp().setupModules(
      resolveLoadedConfig({ modules: [widget({ level: 2 })] }),
      undefined,
      {
        root,
      },
    );
    expect(events).toEqual([{ level: 2 }]);
  });
});
