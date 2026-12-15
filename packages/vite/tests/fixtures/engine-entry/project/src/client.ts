import { createEngine } from "@gwenjs/core";
import { WasmBridgeImpl } from "@gwenjs/core/bootstrap";
import * as glue from "@gwenjs/core/wasm/light-dev/factory";
import { entrySystem, seen } from "gwen-engine-entry-plugin";

declare global {
  var __engineEntry: { counter: number; same: boolean } | undefined;
}

/** Three frames of the page engine with the plugin system installed, then the result for the test. */
// The generated entry boots the page the same way: one bridge on the dev glue the server serves.
const bridge = new WasmBridgeImpl();
await bridge.init("light", { glue, maxEntities: 1000 });
const engine = await createEngine({ variant: "light", _bridge: bridge, _ownsBridge: true });
await engine.use(entrySystem());
await engine.startExternal();
for (let frame = 0; frame < 3; frame += 1) await engine.advance(1 / 60);
const same = seen.engines.length > 0 && seen.engines.every((seenEngine) => seenEngine === engine);
globalThis.__engineEntry = { counter: seen.counter, same };
