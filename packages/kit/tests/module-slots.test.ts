import { describe, expect, it } from "vitest";
import { defineGwenModule, GwenModuleDefinitionError, validateGwenModule } from "../src/module";
import * as kitModule from "../src/module";
const setup = (): void => {};

const child = defineGwenModule({ meta: { name: "@test/child" }, defaults: { level: 0 }, setup });
const kit = defineGwenModule({
  meta: { name: "@test/kit" },
  defaults: { gravity: 0 },
  modules: () => ({ child: child() }),
  setup,
});

function refusal(definition: unknown): unknown {
  try {
    validateGwenModule(definition);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("the call of a module that brings modules", () => {
  it("a call separates slots from options", () => {
    const argument = { gravity: 900, modules: { child: { level: 2 } } };

    const call = kit(argument);

    expect(call.options).toStrictEqual({ gravity: 900 });
    expect(call).toHaveProperty("modules", { child: { level: 2 } });
    expect(argument).toStrictEqual({ gravity: 900, modules: { child: { level: 2 } } });
    expect(kit({ modules: {} })).toHaveProperty("modules", {});
    expect(Object.keys(child({ level: 1 }))).toStrictEqual(["kind", "module", "options"]);
    expect(child({ level: 1 }).options).toStrictEqual({ level: 1 });
  });

  it("two calls of one kit share nothing", () => {
    const argument = { gravity: 1, modules: { child: { level: 1 } } };
    const first = kit(argument);
    const second = kit(argument);

    Object.assign(first.modules ?? {}, { added: true });
    Object.assign(first.options ?? {}, { added: true });

    expect(second.options).toStrictEqual({ gravity: 1 });
    expect(second.modules).toStrictEqual({ child: { level: 1 } });
    expect(argument).toStrictEqual({ gravity: 1, modules: { child: { level: 1 } } });
    // Only the two containers are copies.
    expect(second.modules?.child).toBe(argument.modules.child);
  });

  it("optionalModule does not load", () => {
    expect(kitModule).toHaveProperty("optionalModule");
    let loads = 0;
    const load = async () => {
      loads += 1;
      return child();
    };

    const slot = kitModule.optionalModule(load, { package: "@test/child" });

    expect(slot).toStrictEqual({ kind: "gwen:optional-slot", load, package: "@test/child" });
    expect(loads).toBe(0);
  });

  it("defaults.modules is refused", () => {
    const error = refusal({ meta: { name: "@test/bad" }, defaults: { modules: 1 }, setup });

    expect(error).toBeInstanceOf(GwenModuleDefinitionError);
    expect(error).toMatchObject({ code: "KIT:MODULE_INVALID", fields: ["defaults.modules"] });
    expect(String(error)).toContain('"modules" is the key of the brought modules');
    expect(String(error)).toContain("rename");
  });

  it("modules must be a function", () => {
    for (const modules of [{}, undefined]) {
      const error = refusal({ meta: { name: "@test/bad" }, modules, setup });

      expect(error).toBeInstanceOf(GwenModuleDefinitionError);
      expect(error).toMatchObject({ code: "KIT:MODULE_INVALID", fields: ["modules"] });
    }
    expect(refusal({ meta: { name: "@test/ok" }, modules: () => ({}), setup })).toBeUndefined();
  });
});
