/** The modal scene that the step `covered` pushes over the page. It draws nothing. */
import { defineScene } from "@gwenjs/core/scene";

export const Cover = defineScene("hud-cover", () => {}, { overlay: "modal" });
