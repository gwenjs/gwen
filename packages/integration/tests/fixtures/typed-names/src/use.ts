import { defineConfig } from "@gwenjs/app";
import { useHook } from "@gwenjs/core";
import { defineScene } from "@gwenjs/core/scene";
import { useService } from "@gwenjs/core/system";
import physics2d from "@gwenjs/physics2d/module";

export function useTypedNames(): void {
  useService("physics2d");
  useService("audio");
  useHook("physics:collision", () => {});
  useHook("nav:toGame", () => {});
  defineScene("game", () => {});
  defineConfig({
    modules: [physics2d()],
    mainScene: "game",
  });
}
