import type { GwenEngine } from "../index";

/** What `holdWhenHidden` reads: the `document` of a browser, or any object of the same shape. */
export interface VisibilitySource {
  readonly visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

export function holdWhenHidden(_engine: GwenEngine, _source: VisibilitySource): () => void {
  return () => {};
}
