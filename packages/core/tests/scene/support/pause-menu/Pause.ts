/** @file The menu of the pause menu example (plan 3.5): a modal overlay that closes itself. */

import { onUpdate } from "../../../../src/system/index.js";
import { defineScene, useScenes } from "../../../../src/scene-entry.js";
import { pausePressed, probe } from "./probe.js";

export default defineScene(
  "Pause",
  () => {
    const scenes = useScenes();
    onUpdate(() => {
      probe.menu++;
      if (pausePressed()) void scenes.back();
    });
  },
  { overlay: "modal" },
);
