// Types of index.js, written by tsc with the framework of commit a8b91e121. Never write it again.
import type { EntityId } from "@gwenjs/schema";
/** The drop an actor of the kit is. */
export type DropId = EntityId;
export declare const Drop: import("@gwenjs/core/actor").ActorDefinition<void, {}>;
/** A cloud lets one drop fall: its actor needs `Drop`. */
export declare const Cloud: import("@gwenjs/core/actor").ActorDefinition<void, {}>;
/** A game that never imports it does not ship it. */
export declare const Puddle: import("@gwenjs/core/actor").ActorDefinition<void, {}>;
export declare const Falling: () => import("@gwenjs/core/system").DiscoverablePlugin;
/** Which way a drop goes. A dev build warns on one that rises. */
export declare function fallOf(speed: number): "drops:falls" | "drops:rises";
/** Its drop falls once the scene has waited. */
export declare const Rain: import("@gwenjs/core/scene").SceneFactory<"drops:rain">;
/** A cloud in the sky. The scene does not name `Drop`: the cloud brings it. */
export declare const Sky: import("@gwenjs/core/scene").SceneFactory<"drops:sky">;
