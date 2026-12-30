import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
import { sound } from "./kits";

const meta = { name: "@t/empty" };
const setup = (): void => {};

const kit = defineGwenModule({
  meta,
  defaults: { sound: true },
  modules: (o) => ({
    audio: o.sound && sound(),
    music: o.sound ? sound() : undefined,
    voice: o.sound && optionalModule(async () => sound(), { package: "@gwenjs/kit" }),
  }),
  setup,
});

export const tuned = kit({ sound: false, modules: { audio: { volume: 2 } } });
export const tunedMusic = kit({ modules: { music: { muted: true } } });
export const badName = kit({ modules: { audoi: {} } }); // error: audoi
export const badOption = kit({ modules: { audio: { volum: 2 } } }); // error: volum
export const badMusic = kit({ modules: { music: { mutd: true } } }); // error: mutd
export const off = kit({ modules: { voice: false } });
export const needed = kit({ modules: { audio: false } }); // error: assignable
export const neededToo = kit({ modules: { music: false } }); // error: assignable

export const no = defineGwenModule({ meta, modules: () => ({ audio: false }), setup });
export const shut = no({ modules: { audio: false } }); // error: assignable
export const none = defineGwenModule({ meta, modules: async () => ({ a: undefined }), setup });
export const nul = defineGwenModule({ meta, modules: () => ({ audio: null }), setup }); // error: assignable
export const zero = defineGwenModule({ meta, modules: () => ({ audio: 0 }), setup }); // error: assignable
export const text = defineGwenModule({ meta, modules: () => ({ audio: "" }), setup }); // error: assignable
