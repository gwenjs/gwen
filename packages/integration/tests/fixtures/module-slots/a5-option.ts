import { defineGwenModule } from "@gwenjs/kit/module";

const meta = { name: "@t/option" };
const setup = (): void => {};

export const counted = defineGwenModule<{ moduleCount: number }>({ meta, setup });
export const typed = defineGwenModule<{ modules: number }>({ meta, setup }); // error: modules

export const byDefaults = defineGwenModule({ meta, defaults: { moduleCount: 1 }, setup });
export const inDefaults = defineGwenModule({ meta, defaults: { modules: 1 }, setup }); // error: assignable

export const open = defineGwenModule<Record<string, unknown>>({ meta, setup });
export const none = defineGwenModule<Record<string, never>>({ meta, setup });
