import type { GwenModule } from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenModuleOptions {
    scene?: Record<string, never>; // reserved — no options yet
  }
}

export default {
  meta: { name: "@gwenjs/core:scene" },
  setup(_opts, gwen) {
    gwen.addPlugin({
      src: "@gwenjs/core/bootstrap",
      export: "SceneEnginePlugin",
      name: "gwen:scene",
      provides: ["scene:hook-registry"],
    });
    gwen.addAutoImports([
      { name: "defineScene", from: "@gwenjs/core/scene" },
      { name: "deny", from: "@gwenjs/core/scene" },
      { name: "redirect", from: "@gwenjs/core/scene" },
      { name: "useScenes", from: "@gwenjs/core/scene" },
      { name: "useOwnerScene", from: "@gwenjs/core/scene" },
      { name: "useSystem", from: "@gwenjs/core/scene" },
      { name: "onEnter", from: "@gwenjs/core/scene" },
      { name: "onExit", from: "@gwenjs/core/scene" },
      { name: "onPreload", from: "@gwenjs/core/scene" },
      { name: "onTransitionExit", from: "@gwenjs/core/scene" },
      { name: "onTransitionEnter", from: "@gwenjs/core/scene" },
      // The zone entry is a lean entry of its own: a game that names no zone never loads it.
      { name: "defineZone", from: "@gwenjs/core/zone" },
      { name: "useZones", from: "@gwenjs/core/zone" },
    ]);
  },
} satisfies GwenModule;
