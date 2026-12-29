/** @file The `onEnter` taken from the factory argument runs on a real engine. */

import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene } from "../../src/scene-entry.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("onEnter from the factory argument", () => {
  it("onEnter from the factory argument gets the params of replace", async () => {
    const received: unknown[] = [];
    let error: unknown;
    try {
      const engine = await boot();
      await startScenes(
        engine,
        manifestOf(
          defineScene("Menu", () => {}),
          defineScene("Level", ({ onEnter }) =>
            onEnter((params) => {
              received.push(params);
            }),
          ),
        ),
        "Menu",
      );
      await navigatorOf(engine).replace("Level", { index: 3 });
    } catch (caught) {
      error = caught;
    }

    expect({ received, error }).toEqual({ received: [{ index: 3 }], error: undefined });
  });

  it("self.params is what self.onEnter gets", async () => {
    const read: [unknown, unknown][] = [];
    const typed = defineScene("TypedLevel", (self) =>
      self.onEnter((params) => {
        expectTypeOf(self.params).toEqualTypeOf<typeof params>();
        read.push([self.params, params]);
      }),
    );
    const loose = defineScene("UndeclaredLevel", (self) =>
      self.onEnter((params) => {
        expectTypeOf(self.params).toEqualTypeOf<typeof params>();
        read.push([self.params, params]);
      }),
    );
    const declared = { index: 3 };
    const undeclared = { depth: 4 };
    const engine = await boot();
    const menu = defineScene("SelfTypesMenu", () => {});
    await startScenes(engine, manifestOf(menu, typed, loose), "SelfTypesMenu");

    await navigatorOf(engine).replace("TypedLevel", declared);
    await navigatorOf(engine).replace("UndeclaredLevel", undeclared);

    expect(read).toHaveLength(2);
    expect(read[0]?.[0]).toBe(read[0]?.[1]);
    expect(read[0]?.[0]).toBe(declared);
    expect(read[1]?.[0]).toBe(read[1]?.[1]);
    expect(read[1]?.[0]).toBe(undeclared);
  });
});
