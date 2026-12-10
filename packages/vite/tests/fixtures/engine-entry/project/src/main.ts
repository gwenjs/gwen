import { createEngine } from "@gwenjs/core/node";
import { entrySystem, seen } from "gwen-engine-entry-plugin";

/** Three frames of the project engine with the plugin system installed. */
export async function run() {
  const engine = await createEngine({ variant: "light" });
  try {
    await engine.use(entrySystem());
    await engine.startExternal();
    for (let frame = 0; frame < 3; frame += 1) await engine.advance(1 / 60);
    return { engine, counter: seen.counter, engines: [...seen.engines] };
  } finally {
    await engine.stop();
  }
}
