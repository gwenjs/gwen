import { defineConfig } from "@gwenjs/app";
import { rig, stage } from "../kits.js";

export const config = defineConfig({ modules: [rig(), rig, stage()] });

export const option = rig({ gravity: 1 });
export const badOption = rig({ gravty: 1 }); // error: gravty

export const slot = rig({ modules: { camera: { zoom: 2 } } });
export const badSlot = rig({ modules: { camra: {} } }); // error: camra
export const badSlotOption = rig({ modules: { camera: { zom: 2 } } }); // error: zom

export const off = rig({ modules: { extra: false } });
export const needed = rig({ modules: { camera: false } }); // error: not assignable

export const deep = stage({ modules: { called: { modules: { camera: { zoom: 2 } } } } });
export const badDeep = stage({ modules: { bare: { modules: { camera: { zom: 2 } } } } }); // error: zom
export const badDeepOff = stage({ modules: { called: { modules: { camera: false } } } }); // error: not assignable
