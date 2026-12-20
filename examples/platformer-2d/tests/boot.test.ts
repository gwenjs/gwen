import { expect, it } from "vitest";
import { isGwenModuleCall } from "@gwenjs/kit/module";
import config, { physics2dOptions } from "../gwen.config";

it("boot takes physics2d options from the config constant", () => {
  expect(physics2dOptions).toEqual({ pixelsPerMeter: 50 });
  const [entry] = config.modules ?? [];
  expect(isGwenModuleCall(entry) ? entry.options : undefined).toBe(physics2dOptions);
});
