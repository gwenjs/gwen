import { formatReceived, GWEN_ENGINE_FEATURES, type GwenConfigIssue } from "@gwenjs/schema";
import { isPlainRecord } from "./merge";

const OWNER = "@gwenjs/app";

function issue(path: string, expected: string, value: unknown): GwenConfigIssue {
  return { path, expected, received: formatReceived(value), owner: OWNER };
}

/**
 * Issues of the `features` key of `gwen.config.ts`: a plain object of engine feature names to
 * booleans. Names a module declares are not checked here.
 */
export function featureIssues(value: unknown): GwenConfigIssue[] {
  if (value === undefined) return [];
  if (!isPlainRecord(value))
    return [issue("features", "an object of feature name to boolean", value)];
  const issues: GwenConfigIssue[] = [];
  const names = GWEN_ENGINE_FEATURES.map((name) => `"${name}"`).join(", ");
  for (const name of Object.keys(value)) {
    const path = `features.${name}`;
    const entry = value[name];
    if (!GWEN_ENGINE_FEATURES.includes(name)) issues.push(issue(path, `one of ${names}`, entry));
    else if (entry !== undefined && typeof entry !== "boolean")
      issues.push(issue(path, "true or false", entry));
  }
  return issues;
}
