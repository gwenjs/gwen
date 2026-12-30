/** The warning on the versions out of range that the game chose: `GwenApp.packageIssues`. */
import type { GwenApp } from "@gwenjs/app/resolve";

export type ChosenPackages = GwenApp["packageIssues"];

/** One warning for each chosen version: the kit, what it asks for, and what is installed. */
export function chosenPackageWarnings(issues: ChosenPackages): string[] {
  return issues.flatMap(({ askedBy, package: name, range, problem }) =>
    problem.kind === "range"
      ? [
          `[gwen-vite] "${askedBy}" asks for "${name}" ${range}, and ${problem.installed} is installed. The build goes on: the game chose this copy.`,
        ]
      : [],
  );
}
