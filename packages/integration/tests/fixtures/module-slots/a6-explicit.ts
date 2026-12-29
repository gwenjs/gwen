import { defineGwenModule } from "@gwenjs/kit/module";
import { sound } from "./kits";

const meta = { name: "@t/explicit" };
const setup = (): void => {};
const modules = () => ({ sound: sound() });

export const inferred = defineGwenModule({ meta, modules, setup });
export const plain = defineGwenModule<{ level: number }>({ meta, setup });
export const explicit = defineGwenModule<{ level: number }>({ meta, modules, setup }); // error: assignable
export const inline = defineGwenModule<{ level: number }>({ meta, modules: () => ({}), setup }); // error: assignable
