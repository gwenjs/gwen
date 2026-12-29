import { defineGwenModule } from "@gwenjs/kit/module";
import { sound } from "./kits";

type O = { level: number };
const meta = { name: "@t/explicit" };
const setup = (): void => {};
const modules = () => ({ sound: sound() });
const brought = modules;

export const inferred = defineGwenModule({ meta, modules, setup });
export const plain = defineGwenModule<O>({ meta, setup });
export const explicit = defineGwenModule<O>({ meta, modules, setup }); // error: assignable
export const other = defineGwenModule<O>({ meta, modules: brought, setup }); // error: assignable
export const later = defineGwenModule<O>({ meta, modules: async () => modules(), setup }); // error: assignable
