import type { GwenHotKind } from "@gwenjs/core/hmr";

/** What an applied swap reports. Browser-free: the page and the dev server print the same text. */
export interface AppliedReport {
  readonly kind: GwenHotKind;
  readonly name: string;
  readonly count: number;
  readonly failed?: number;
  readonly detail?: string;
}

function isHotKind(value: unknown): value is GwenHotKind {
  return (
    value === "system" ||
    value === "plugin" ||
    value === "actor" ||
    value === "scene" ||
    value === "layout" ||
    value === "zone" ||
    value === "component"
  );
}

export function resetList(kind: GwenHotKind): string {
  switch (kind) {
    case "system":
    case "plugin":
      return "closure state";
    case "actor":
      return "closure state, children";
    case "scene":
      return "scene entities, onEnter";
    case "layout":
      return "layout entity ids";
    case "zone":
      return "closure state, zone entities";
    case "component":
      return "nothing";
  }
}

export function appliedLine(report: AppliedReport): string {
  const detail = report.detail === undefined ? "" : ` — ${report.detail}`;
  const { failed = 0 } = report;
  if (failed > 0) {
    return `[GWEN HMR] not applied ${report.kind} ${report.name} (${report.count} applied, ${failed} failed) — the next good save runs it${detail}`;
  }
  return `[GWEN HMR] applied ${report.kind} ${report.name} (${report.count})${detail} — reset: ${resetList(report.kind)}`;
}

/** The line of an `applied` payload the page sent, or null when the payload is not one. */
export function appliedLineOf(applied: Record<string, unknown>): string | null {
  const { kind, name, count, failed, detail } = applied;
  if (!isHotKind(kind) || typeof name !== "string" || typeof count !== "number") return null;
  return appliedLine({
    kind,
    name,
    count,
    ...(typeof failed === "number" ? { failed } : {}),
    ...(typeof detail === "string" ? { detail } : {}),
  });
}

/** The line of a `notApplied` payload the page sent, or null when the payload is not one. */
export function notAppliedLineOf({ file, reason }: Record<string, unknown>): string | null {
  if (typeof file !== "string" || typeof reason !== "string") return null;
  return `[GWEN HMR] not applied ${file} — ${reason}`;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The `url:line:column` of each frame of a stack of Chromium, Firefox or Safari. */
export function framesOf(stack: string): { url: string; line: number; column: number }[] {
  return stack.split("\n").flatMap((text) => {
    const frame = text.trim();
    const at = frame.lastIndexOf("http", frame.indexOf("://"));
    const parts = frame.slice(at, frame.endsWith(")") ? -1 : frame.length).split(":");
    const column = Number(parts.pop());
    const line = Number(parts.pop());
    const url = parts.join(":");
    return at >= 0 && line > 0 && column > 0 && URL.canParse(url) ? [{ url, line, column }] : [];
  });
}
