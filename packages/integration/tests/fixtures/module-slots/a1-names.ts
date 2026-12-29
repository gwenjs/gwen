import { defineConfig } from "@gwenjs/app";
import type { AnyGwenModule } from "@gwenjs/kit/module";
import { asyncKit, platformer as p, sound, theater as t } from "./kits";

export const config = defineConfig({ modules: [p(), p, p({ gravity: 1 }), asyncKit] });
export const any: AnyGwenModule[] = [p, asyncKit];

export const kitOption = p({ gravity: 900 });
export const badKitOption = p({ gravty: 900 }); // error: gravty

export const slot = p({ modules: { physics2d: {} } });
export const badSlot = p({ modules: { physic2d: {} } }); // error: physic2d

export const option = p({ modules: { physics2d: { pixelsPerMeter: 50 } } });
export const badOption = p({ modules: { physics2d: { pixelsPerMetre: 50 } } }); // error: Metre
export const badValue = p({ modules: { physics2d: { pixelsPerMeter: "x" } } }); // error: string

export const optional = p({ modules: { input: { volume: 2 } } });
export const badOptional = p({ modules: { input: { volum: 2 } } }); // error: volum

export const nested = p({ modules: { rig: { modules: { camera: { zoom: 2 } } } } });
export const badNestedSlot = p({ modules: { rig: { modules: { camra: {} } } } }); // error: camra
export const badNested = p({ modules: { rig: { modules: { camera: { zom: 2 } } } } }); // error: zom

export const deep = t({ modules: { called: { modules: { sound: { volume: 2 } } } } });
export const deepBare = t({ modules: { bare: { modules: { sound: { volume: 2 } } } } });
export const deepLazy = t({ modules: { lazy: { modules: { sound: { volume: 2 } } } } });
export const badDeepSlot = t({ modules: { called: { modules: { sund: {} } } } }); // error: sund
export const badDeep = t({ modules: { bare: { modules: { sound: { volum: 2 } } } } }); // error: volum
export const badDeepKey = t({ modules: { lazy: { volume: 2 } } }); // error: volume

export const later = asyncKit({ modules: { sound: { muted: true } } });
export const badLaterSlot = asyncKit({ modules: { sund: {} } }); // error: sund
export const badLater = asyncKit({ modules: { sound: { mutd: true } } }); // error: mutd

export const plain = sound({ volume: 2 });
export const plainSlots = sound({ modules: {} }); // error: modules
export const badEntry = defineConfig({ modules: [p({ modules: { physic2d: {} } })] }); // error: phys
