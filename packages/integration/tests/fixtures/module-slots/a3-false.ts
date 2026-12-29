import { asyncKit, platformer as p } from "./kits";

export const off = p({ modules: { input: false } });
export const needed = p({ modules: { physics2d: false } }); // error: not assignable
export const neededKit = p({ modules: { rig: false } }); // error: not assignable
export const deep = p({ modules: { rig: { modules: { camera: false } } } }); // error: not assignable
export const later = asyncKit({ modules: { sound: false } }); // error: not assignable
