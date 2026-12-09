import { describe, expect, it } from "vitest";
import { liveWasmBridge } from "../src/internal/unchecked";
import type { Physics3DWasmBridge } from "../src/plugin/bridge";
import { partialBridge } from "./support/partial-bridge";

describe("liveWasmBridge", () => {
  it("returns the very bridge it is given, so exports keep their receiver", () => {
    const bridge: Physics3DWasmBridge = partialBridge({
      physics3d_has_body(this: Physics3DWasmBridge) {
        return this === bridge;
      },
    });
    expect(liveWasmBridge(bridge)).toBe(bridge);
    expect(liveWasmBridge(bridge).physics3d_has_body(0)).toBe(true);
  });

  it("keeps the failure of a missing bridge: the first export read throws a TypeError", () => {
    expect(() => liveWasmBridge(null).physics3d_has_body).toThrow(TypeError);
  });
});
