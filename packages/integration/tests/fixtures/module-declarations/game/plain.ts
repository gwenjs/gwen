import { bare, sound } from "../plain.js";

export const option = sound({ volume: 2 });
export const badOption = sound({ volum: 2 }); // error: volum
export const slots = sound({ modules: {} }); // error: modules

export const none = bare({});
export const badNone = bare({ volume: 2 }); // error: undefined
