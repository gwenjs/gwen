import type { AnyGwenModule } from "@gwenjs/schema";

export default {
  meta: { name: "@gwenjs/core:actor" },
  setup(_opts, gwen) {
    gwen.addAutoImports([
      { name: "defineActor", from: "@gwenjs/core/actor" },
      { name: "definePrefab", from: "@gwenjs/core/actor" },
      { name: "onStart", from: "@gwenjs/core/actor" },
      { name: "onDestroy", from: "@gwenjs/core/actor" },
      { name: "onRelease", from: "@gwenjs/core/actor" },
      { name: "onReset", from: "@gwenjs/core/actor" },
      { name: "onEnable", from: "@gwenjs/core/actor" },
      { name: "onDisable", from: "@gwenjs/core/actor" },
      { name: "useActor", from: "@gwenjs/core/actor" },
      { name: "useTransform", from: "@gwenjs/core/actor" },
      { name: "useTransform3D", from: "@gwenjs/core/actor" },
      { name: "useChildren", from: "@gwenjs/core/actor" },
      { name: "useEntityId", from: "@gwenjs/core/actor" },
      { name: "tryUseEntityId", from: "@gwenjs/core/actor" },
      { name: "useSelf", from: "@gwenjs/core/actor" },
      { name: "useStates", from: "@gwenjs/core/actor" },
      { name: "usePrefab", from: "@gwenjs/core/actor" },
      { name: "defineActorPool", from: "@gwenjs/core/actor" },
      { name: "useActorPool", from: "@gwenjs/core/actor" },
      { name: "useActorQuery", from: "@gwenjs/core/actor" },
      { name: "useActorLookup", from: "@gwenjs/core/actor" },
      { name: "defineTrait", from: "@gwenjs/core/actor" },
      { name: "useTrait", from: "@gwenjs/core/actor" },
      { name: "useTraitOf", from: "@gwenjs/core/actor" },
      { name: "watchActorLeaks", from: "@gwenjs/core/actor" },
      { name: "defineLayout", from: "@gwenjs/core/actor" },
      { name: "useLayout", from: "@gwenjs/core/actor" },
      { name: "placeActor", from: "@gwenjs/core/actor" },
      { name: "placeGroup", from: "@gwenjs/core/actor" },
      { name: "placePrefab", from: "@gwenjs/core/actor" },
    ]);
  },
} satisfies AnyGwenModule;
