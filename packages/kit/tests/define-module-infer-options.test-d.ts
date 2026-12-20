import { describe, expectTypeOf, it } from "vitest";
import { defineGwenModule, type GwenModuleFactory } from "../src/module";

interface TypedOptions {
  level: number;
}

describe("module options inference", () => {
  it("a module with nothing to infer takes no options", () => {
    const bare = defineGwenModule({ meta: { name: "@test/bare" }, setup() {} });
    expectTypeOf(bare).toBeCallableWith();
    expectTypeOf(bare).toBeCallableWith({});
    type BareOptions = NonNullable<Parameters<typeof bare>[0]>;
    expectTypeOf<{ anything: number }>().not.toExtend<BareOptions>();

    const explicit = defineGwenModule<TypedOptions>({
      meta: { name: "@test/explicit" },
      setup() {},
    });
    expectTypeOf(explicit).toBeCallableWith({ level: 1 });
    type ExplicitOptions = NonNullable<Parameters<typeof explicit>[0]>;
    expectTypeOf<{ level: string }>().not.toExtend<ExplicitOptions>();
    expectTypeOf<{ typoKey: number }>().not.toExtend<ExplicitOptions>();

    const fromDefaults = defineGwenModule({
      meta: { name: "@test/defaults" },
      defaults: { level: 1 },
      setup() {},
    });
    expectTypeOf(fromDefaults).toBeCallableWith({ level: 2 });
    type DefaultsOptions = NonNullable<Parameters<typeof fromDefaults>[0]>;
    expectTypeOf<{ typoKey: number }>().not.toExtend<DefaultsOptions>();

    const fromSetup = defineGwenModule({
      meta: { name: "@test/setup" },
      setup(options: TypedOptions) {
        void options.level;
      },
    });
    expectTypeOf(fromSetup).toBeCallableWith({ level: 2 });
    type SetupOptions = NonNullable<Parameters<typeof fromSetup>[0]>;
    expectTypeOf<{ typoKey: number }>().not.toExtend<SetupOptions>();

    const fromValidate = defineGwenModule({
      meta: { name: "@test/validate" },
      validate(options: TypedOptions) {
        return options.level < 0 ? [] : [];
      },
      setup() {},
    });
    expectTypeOf(fromValidate).toBeCallableWith({ level: 2 });
    type ValidateOptions = NonNullable<Parameters<typeof fromValidate>[0]>;
    expectTypeOf<{ typoKey: number }>().not.toExtend<ValidateOptions>();
  });

  it("a GwenModuleFactory with no options type takes no options", () => {
    type BareFactoryOptions = NonNullable<Parameters<GwenModuleFactory>[0]>;
    expectTypeOf<{ anything: number }>().not.toExtend<BareFactoryOptions>();
    expectTypeOf<Record<string, never>>().toExtend<BareFactoryOptions>();
  });
});
