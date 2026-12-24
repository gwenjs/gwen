import type { AnyGwenModule } from "@gwenjs/schema";

export default {
  meta: { name: "@gwenjs/core:scene" },
  setup(_opts, gwen) {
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
      { name: "defineStore", from: "@gwenjs/core/store" },
      { name: "useStore", from: "@gwenjs/core/store" },
      { name: "useSave", from: "@gwenjs/core/store" },
    ]);
  },
} satisfies AnyGwenModule;
