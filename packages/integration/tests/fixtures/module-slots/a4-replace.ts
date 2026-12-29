import { defineGwenModule } from "@gwenjs/kit/module";
import { platformer as p, rig } from "./kits";

const other = defineGwenModule({ meta: { name: "@t/other" }, defaults: { step: 1 }, setup() {} });

export const called = p({ modules: { physics2d: other({ step: 2 }) } });
export const bare = p({ modules: { physics2d: other } });
export const optionalCalled = p({ modules: { input: other() } });
export const optionalBare = p({ modules: { input: other } });
export const kitInSlot = p({ modules: { physics2d: rig({ modules: { camera: { zoom: 2 } } }) } });
export const notModule = p({ modules: { physics2d: 42 } }); // error: not assignable
