/** @file The kinds of the values of a store state, and how a state is filled in place. */

export const kindOf = (value: unknown): string =>
  value === null ? "null" : Array.isArray(value) ? "array" : typeof value;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  kindOf(value) === "object";

/** Give `state` the keys and values of `fresh`, in place: whoever holds `state` sees them. */
export function restore<State extends object>(state: State, fresh: State): void {
  for (const key in state) {
    if (!Object.prototype.hasOwnProperty.call(fresh, key)) delete state[key];
  }
  if (Array.isArray(state) && Array.isArray(fresh)) state.length = fresh.length;
  Object.assign(state, fresh);
}
