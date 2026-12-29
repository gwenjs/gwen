/**
 * @file A kit in `modules` of the app: its slots are not options, and what it brings runs first.
 */

import { describe, expect, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";

describe("a kit given as a value", () => {
  it("the brought module runs first", async () => {
    const events: unknown[] = [];
    const child = defineGwenModule({
      meta: { name: "@test/child" },
      setup() {
        events.push("child setup");
      },
    });
    const kit = defineGwenModule({
      meta: { name: "@test/kit" },
      defaults: { gravity: 0 },
      modules: () => ({ child: child() }),
      validate(options) {
        events.push({ validate: { ...options } });
        return [];
      },
      setup(options) {
        events.push({ setup: { ...options } });
      },
    });
    const modules = [kit({ gravity: 900 })];

    await new GwenApp().setupModules(resolveLoadedConfig({ modules, localModulesDir: false }));

    expect(events).toStrictEqual([
      { validate: { gravity: 900 } },
      "child setup",
      { setup: { gravity: 900 } },
    ]);
  });
});
