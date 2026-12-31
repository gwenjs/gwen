/** What the call of `kit-loop.source.ts` does. A test sets it. */
export const kitLoop = {
  onRow: (_row: number): void => {},
};

export function visit(row: number): void {
  kitLoop.onRow(row);
}
