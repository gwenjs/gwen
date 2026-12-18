/** @file The level of the pause menu example (plan 3.5): one update hook that opens the menu. */

import { onUpdate } from "../../../../src/system/index.js";
import { defineScene, useScenes } from "../../../../src/scene-entry.js";
import { pausePressed, probe } from "./probe.js";

export default defineScene("Level", () => {
  const scenes = useScenes();
  onUpdate(() => {
    probe.level++;
    if (pausePressed()) void scenes.push("Pause");
  });
});
