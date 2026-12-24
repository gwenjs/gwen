// `src/ground.ts` of `app-physics3d` with a mesh collider: a test that needs the BVH worker in a
// build puts this file in place of the fixture's own.
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { useMeshCollider, useStaticBody } from "@gwenjs/physics3d";

export const Ground = defineActor(definePrefab([]), () => {
  useStaticBody();
  useMeshCollider({
    vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
  });
});
