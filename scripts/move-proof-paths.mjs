function isDocsPath(path) {
  return path.endsWith(".md") || path === "docs" || path.startsWith("docs/") || path.includes("/docs/");
}
export function isTestPath(file) {
  const path = String(file).split("\\").join("/");
  if (isDocsPath(path)) return false;
  return !isProductionPath(file);
}
export function isProductionPath(file) {
  const path = String(file).split("\\").join("/");
  if (isDocsPath(path)) return false;
  if (/\.(?:test|spec|pw)\.(?:mjs|cjs|js|jsx|ts|tsx|mts|cts)$/.test(path)) return false;
  if (/(?:_test|\.test)\.rs$/.test(path)) return false;
  if (/^crates\/[^/]+\/tests\/.*\.rs$/.test(path)) return false;
  return true;
}
