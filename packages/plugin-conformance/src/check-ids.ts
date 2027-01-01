/** Ticket order. This list defines `ConformanceCheckId` and the check order. */
export const CONFORMANCE_CHECK_IDS = [
  "exports",
  "snapshot-values",
  "snapshot-types",
  "publint",
  "attw",
  "readme",
  "imports",
  "augment",
  "hooks",
  "error-prefix",
  "test-mocks",
  "peers",
  "side-effects",
  "module-types",
  "kit-entries",
  "kit-names",
  "compiled",
  "free-names",
  "manifest",
  "lockfile",
] as const;

export type ConformanceCheckId = (typeof CONFORMANCE_CHECK_IDS)[number];
