import type { GwenModuleOptions } from "@gwenjs/schema";
import type SceneModule from "../../src/scene/module";
import type SystemModule from "../../src/system/module";
import { describe, it } from "vitest";

// The two default imports load the `GwenModuleOptions` blocks of the scene and system modules.
type _Loaded = [typeof SceneModule, typeof SystemModule];

type _AbsentKey<T, K extends PropertyKey> = K extends keyof T ? 0 : 1;

describe("the reserved module options are gone", () => {
  it("scene and system are not module option keys", () => {
    const absent: [
      _AbsentKey<GwenModuleOptions, "scene">,
      _AbsentKey<GwenModuleOptions, "system">,
    ] = [1, 1];
    void absent;
  });
});

export type { _Loaded };
