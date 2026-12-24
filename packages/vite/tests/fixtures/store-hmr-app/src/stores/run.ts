import { defineStore } from "@gwenjs/core/store";

// No hot accept here: an edit of this file reaches the scene and the system that import it.
export const Run = defineStore("run", () => ({ score: 0 }));
export const Level = defineStore("level", () => ({ score: 0 }), { scope: "scene" });
