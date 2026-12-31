// The literal shapes of 55c8868f8. A plain module may gain an optional `modules` key. It may also
// have the optional `constantCalls` and `definers` keys. Nothing else.
import { defineGwenModule, type GwenModuleCall } from "@gwenjs/kit/module";
import type {
  DeepPartial,
  GwenConfigIssue,
  GwenConstantCall,
  GwenDefiner,
  GwenImplements,
  GwenKit,
  GwenModule,
  GwenModuleFeature,
} from "@gwenjs/schema";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Options = { level: number };
type FeaturesFn = {
  bivarianceHack(options: Options): readonly GwenModuleFeature[];
}["bivarianceHack"];

interface BaseCall {
  readonly kind: "gwen:module-call";
  readonly module: GwenModule<Options>;
  readonly options?: DeepPartial<Options> | undefined;
}

interface BaseDefinition {
  meta: { name: string; configKey?: string; version?: string; coreBuild?: { id: string } };
  implements?: GwenImplements;
  constantCalls?: readonly GwenConstantCall[];
  definers?: readonly GwenDefiner[];
  defaults?: DeepPartial<Options>;
  features?: readonly GwenModuleFeature[] | FeaturesFn;
  validate?(options: Options): readonly GwenConfigIssue[];
  setup(options: Options, gwen: GwenKit): void | Promise<void>;
}

const plain = defineGwenModule<Options>({ meta: { name: "@t/plain" }, setup() {} });
const inferred = defineGwenModule({ meta: { name: "@t/in" }, defaults: { level: 1 }, setup() {} });

// A definition typed on its own still goes to a call with explicit options.
declare const definition: GwenModule<Options>;
export const annotated = defineGwenModule<Options>(definition);
export const spread = defineGwenModule<Options>({ ...definition, meta: { name: "@t/spread" } });

type Call = ReturnType<typeof plain>;
type Added = Exclude<keyof Call, keyof BaseCall>;
type Signature = [options?: DeepPartial<Options> | undefined];
type Factory = GwenModule<Options> & ((options?: DeepPartial<Options>) => GwenModuleCall<Options>);

export const call: Equal<Omit<Call, "modules">, Omit<BaseCall, never>> = true;
export const added: Equal<Exclude<Added, "modules">, never> = true;
export const optional: {} extends Pick<Call, Extract<keyof Call, "modules">> ? true : false = true;
export const signature: Equal<Parameters<typeof plain>, Signature> = true;
export const inferredSignature: Equal<Parameters<typeof inferred>, Signature> = true;
export const factory: Equal<typeof plain, Factory> = true;

export const keys: Equal<keyof GwenModule<Options>, keyof BaseDefinition | "modules"> = true;
export const fields: Equal<
  Omit<GwenModule<Options>, "modules">,
  Omit<BaseDefinition, never>
> = true;
export const key: {} extends Pick<GwenModule<Options>, "modules"> ? true : false = true;
