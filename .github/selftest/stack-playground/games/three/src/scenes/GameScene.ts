import { use3DCamera } from "@gwenjs/camera3d";
import { defineScene } from "@gwenjs/core/scene";
import { useThreeObject } from "@gwenjs/renderer-three";
import { Mesh, MeshBasicMaterial, PlaneGeometry } from "@gwenjs/renderer-three/three";

export const GameScene = defineScene("Game", () => {
  use3DCamera({ position: { x: 0, y: 0, z: 10 } });
  // Far wider than what the camera sees: a pixel that is not green is one the view did not draw.
  const material = new MeshBasicMaterial({ color: 0x00ff00 });
  useThreeObject(new Mesh(new PlaneGeometry(1000, 1000), material));
});
