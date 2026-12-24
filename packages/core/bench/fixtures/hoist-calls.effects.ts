/** What the calls of `hoist-calls.source.ts` do. A test sets it. */
declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "hoist:hit": (row: number) => void;
  }
}

export const cadence = {
  /** `emit` on each row with `row % every === 1 % every`. */
  every: 4,
  /** `strike` and `sound.tap` on rows 2 and 3 of each group. 0: never. */
  struck: 4,
  tapped: 4,
  onStrike: (_row: number): void => {},
  onTap: (_row: number): void => {},
};

export function strike(row: number): void {
  cadence.onStrike(row);
}

export const sound = { tap: (row: number): void => cadence.onTap(row) };
