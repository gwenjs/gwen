// One object for each copy of this file: a second copy counts itself again, and it misses what
// the plugin wrote in the first one.
globalThis.__htmlStateCopies = (globalThis.__htmlStateCopies ?? 0) + 1;

export const state = { drawer: "unset" };
