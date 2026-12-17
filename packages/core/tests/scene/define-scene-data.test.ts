import { describe, expect, it } from "vitest";

import { defineScene } from "../../src/scene-entry.js";

describe("defineScene as data", () => {
  it("defineScene exposes sceneName, factory and options, runs nothing", () => {
    let runs = 0;
    const factory = (): void => {
      runs++;
    };

    const plain = defineScene("DataPlain", factory);
    const kept = defineScene("DataKept", factory, { keepAlive: true });

    expect({
      runs,
      sceneName: plain.sceneName,
      sameFactory: plain.factory === factory,
      plainOptions: plain.options,
      keepAlive: kept.options?.keepAlive,
    }).toEqual({
      runs: 0,
      sceneName: "DataPlain",
      sameFactory: true,
      plainOptions: undefined,
      keepAlive: true,
    });
  });
});
