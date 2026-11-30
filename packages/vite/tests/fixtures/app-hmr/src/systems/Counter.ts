import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { SHARED } from "../modules/shared";
import { Score } from "../components/Score";

export const CounterSystem = defineSystem("CounterSystem", () => {
  const query = useQuery([Score]);
  globalThis.__systemVersion = "v1";
  globalThis.__shared = SHARED;
  onUpdate(() => {
    for (const chunk of query) {
      const score = chunk.get(Score);
      for (let row = 0; row < chunk.count; row += 1) {
        score.value[row] = (score.value[row] ?? 0) + 1;
        // Only the scene marker: row and chunk order is not stable, and the layout marker respawns.
        if (String(chunk.entityId(row)) === globalThis.__markerByTag?.scene) {
          globalThis.__score0 = score.value[row];
        }
      }
    }
  });
});
