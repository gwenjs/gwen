/** What the scene of the screen rate fixture gives its page. */

/** What one `engine:render` found. */
export interface Drawn {
  /** The `dt` of each update since the last render that had time. */
  readonly steps: readonly number[];
  /** x of the runner as a renderer reads it, through `transform:2d`. */
  readonly pose: number;
  /** x of the camera as it is drawn. */
  readonly camera: number;
  /** x of the body of the runner: its own position, not the drawn one. */
  readonly body: number;
}

declare global {
  var __rate:
    | { readonly drawn: Drawn[]; body(): number; hold(): void; release(): void }
    | undefined;
}
