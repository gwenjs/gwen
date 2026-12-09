/** `file:` glue URL and `data:` wasm URL for the built binary. */
export { nodeArtefactUrls } from "../../../src/testing.js";

/** Three `gc()` passes, each followed by a macrotask, so a dropped ref can be collected. */
export async function forceGc(): Promise<void> {
  const gc = Reflect.get(globalThis, "gc");
  if (typeof gc !== "function") {
    throw new Error("globalThis.gc is not a function");
  }
  for (let pass = 0; pass < 3; pass += 1) {
    gc();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}
