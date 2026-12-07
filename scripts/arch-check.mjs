/** Stub so the dependency tests fail on their assertions. The check replaces it. */
export function DependencyCheck() {
  return { violations: [], stale: [] };
}
