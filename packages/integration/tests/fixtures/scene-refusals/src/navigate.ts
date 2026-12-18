import type { GwenSceneNavigator } from "@gwenjs/schema";

declare const scenes: GwenSceneNavigator;

export function navigate(): void {
  void scenes.replace("Level");
  void scenes.push("Pause");
  void scenes.replace("Pause");
  void scenes.replace("Nowhere");
  void scenes.push("Nowhere");
  void scenes.close("Nowhere");
}
