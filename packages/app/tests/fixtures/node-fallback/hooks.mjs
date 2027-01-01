/**
 * One job of `node-fallback.test.ts` in a plain Node process: a real `GwenApp` runs the build hook
 * of a kit. It prints what each hook gave, as JSON.
 */

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { defineGwenModule } from "@gwenjs/kit/module";
import { GwenApp } from "../../../src/app.ts";
import { resolveLoadedConfig } from "../../../src/config.ts";

const job = JSON.parse(process.argv[2]);
const own = new Error("own");

async function built(hook) {
  const kit = defineGwenModule({
    meta: { name: "a" },
    setup(_options, gwen) {
      gwen.hook("build:done", hook);
    },
  });
  try {
    const config = resolveLoadedConfig({ modules: [kit()] });
    await new GwenApp().setupModules(config, { root: job.root });
    return { built: true };
  } catch (error) {
    if (error === own) return { same: true };
    const { code, message, cause } = error;
    return { code, message, cause: cause?.message };
  }
}

const result = {
  limit: await built(() => import(pathToFileURL(join(job.root, "lim.ts")).href)),
  own: await built(() => {
    throw own;
  }),
  none: await built(undefined),
};
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exit(0);
