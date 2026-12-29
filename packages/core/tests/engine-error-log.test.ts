/**
 * @file What a dev build hands the log provider for a bus event of level `error` or `fatal`: the
 * thrown value, so its stack, and the owner of the event.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenLogEntry } from "@gwenjs/schema";

import * as bootstrap from "../src/bootstrap.js";
import { CoreErrorCodes } from "../src/errors.generated.js";
import { defineScene } from "../src/scene/runtime/define-scene";
import { onEnter } from "../src/scene/runtime/scene-context";
import {
  boot,
  manifestOf,
  navigatorOf,
  rejectionOf,
  stopEngines,
} from "./scene/support/scene-nav-harness.js";

afterEach(stopEngines);

describe.runIf(__GWEN_DEV__)("the log of a bus error", () => {
  it("a dev build logs a bus error with its value", async () => {
    const entries: GwenLogEntry[] = [];
    const engine = await boot({
      logger: { providers: [{ handle: (entry) => void entries.push(entry) }] },
    });
    const thrown = new Error("enter boom");
    const Menu = defineScene("Menu", () => {
      onEnter(() => {
        throw thrown;
      });
    });
    await bootstrap.startScenes(engine, manifestOf(Menu), undefined);
    const code = CoreErrorCodes.PLUGIN_RUNTIME_ERROR;

    await rejectionOf(navigatorOf(engine).replace("Menu"));
    engine.errors.emit({ level: "error", code, message: "bare" });
    engine.errors.emit({ level: "error", code, message: "zero", error: 0 });
    engine.errors.emit({ level: "warning", code, message: "warned", error: thrown, source: "x" });

    const logged = (message: string) =>
      entries.filter((entry) => entry.message === message).map((entry) => entry.payload);
    expect({
      enter: logged("enter boom"),
      bare: logged("bare"),
      zero: logged("zero"),
      warned: logged("warned"),
    }).toStrictEqual({
      enter: [{ code, error: thrown, source: "scene:Menu" }],
      bare: [{ code }],
      zero: [{ code, error: 0 }],
      warned: [{ code }],
    });
  });
});
