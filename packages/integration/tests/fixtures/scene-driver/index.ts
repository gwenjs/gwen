/**
 * Starts the scenes of a test on a real engine. `startScenes` lives on `@gwenjs/core/bootstrap`,
 * a path a test may not name (the `core-dependency` rule of architecture/map.json); a fixture may.
 */
import { startScenes } from "@gwenjs/core/bootstrap";
import type { GwenEngine } from "@gwenjs/core";
import type { SceneFactory } from "@gwenjs/core/scene";

/** Register `scenes` on `engine` and enter `main`, as `startScenes` does for a game. */
export async function runScenes(
  engine: GwenEngine,
  scenes: readonly SceneFactory[],
  main: string,
): Promise<void> {
  await startScenes(
    engine,
    (registry) => {
      for (const scene of scenes) registry.register(scene);
    },
    main,
  );
}
