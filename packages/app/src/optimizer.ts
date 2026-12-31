import { formatReceived, type GwenConfigIssue } from "@gwenjs/schema";
import { isPlainRecord } from "./merge";

function issue(path: string, expected: string, value: unknown): GwenConfigIssue {
  return { path, expected, received: formatReceived(value), owner: "@gwenjs/app" };
}

/** Issues of the `optimizer` key of `gwen.config.ts`: a boolean or `{ debug?: boolean }`. */
export function optimizerIssues(value: unknown): GwenConfigIssue[] {
  if (value === undefined || typeof value === "boolean") return [];
  if (!isPlainRecord(value))
    return [issue("optimizer", "true, false or { debug?: boolean }", value)];
  const issues: GwenConfigIssue[] = [];
  for (const [name, entry] of Object.entries(value)) {
    const path = `optimizer.${name}`;
    if (name !== "debug") issues.push(issue(path, "a known key: debug", entry));
    else if (entry !== undefined && typeof entry !== "boolean")
      issues.push(issue(path, "a boolean", entry));
  }
  return issues;
}
