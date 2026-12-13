import { useHook } from "@gwenjs/core";

export function useGameStart(): void {
  useHook("game:start", () => {});
}
