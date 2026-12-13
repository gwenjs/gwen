import type { ServiceChangeEvent, ServiceChangeReason } from "@gwenjs/schema";
import { CoreErrorCodes } from "../errors.generated.js";
import { isThenable } from "../context/error-isolation.js";
import { popEngine, pushEngine } from "./engine-local.js";
import { engineDev } from "./dev-seam.js";
import type { ServiceWriteResult } from "./service-container.js";

import type { ScopeEngine } from "../context/scope.js";

export interface ServiceChangeNotice {
  readonly hook: "service:provided" | "service:removed";
  readonly key: string;
  readonly value: unknown;
  readonly owner: string | undefined;
  readonly reason: ServiceChangeReason;
}

function reportServiceHookFailure(
  engine: ScopeEngine,
  hook: string,
  key: string,
  error: unknown,
): void {
  engine.errors.emit({
    level: "error",
    code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
    message: error instanceof Error ? error.message : String(error),
    source: hook,
    error,
    context: { hook, key },
  });
}

function runServiceListener(
  engine: ScopeEngine,
  hook: ServiceChangeNotice["hook"],
  key: string,
  handler: (event: ServiceChangeEvent) => unknown,
  event: ServiceChangeEvent,
): void {
  const previous = pushEngine(engine);
  try {
    const result = handler(event);
    if (isThenable(result)) {
      void Promise.resolve(result).then(undefined, (rejected: unknown) => {
        reportServiceHookFailure(engine, hook, key, rejected);
      });
    }
  } catch (error) {
    reportServiceHookFailure(engine, hook, key, error);
  } finally {
    popEngine(engine, previous);
  }
}

function fireServiceChange(
  engine: ScopeEngine,
  hook: ServiceChangeNotice["hook"],
  key: string,
  event: ServiceChangeEvent,
): void {
  const args: [ServiceChangeEvent] = [event];
  engine.hooks.callHookWith(
    (hookList) => {
      for (const handler of hookList) {
        runServiceListener(engine, hook, key, handler, event);
      }
    },
    hook,
    args,
  );
}

export function emitServiceChange(engine: ScopeEngine, notice: ServiceChangeNotice): void {
  // The registry only emits keys it stored; value comes from the same store.
  const fields = {
    key: notice.key,
    value: notice.value,
    owner: notice.owner,
    reason: __GWEN_DEV__
      ? engineDev().serviceReason(engine, notice.owner, notice.reason)
      : notice.reason,
  };
  const event = fields as ServiceChangeEvent; // boundary: the notice carries one member of the event union, selected by its hook
  if (notice.hook === "service:removed") {
    fireServiceChange(engine, "service:removed", notice.key, event);
  } else {
    fireServiceChange(engine, "service:provided", notice.key, event);
  }
}

export function announceDirectWrite(
  engine: ScopeEngine,
  key: string,
  value: unknown,
  write: ServiceWriteResult,
): void {
  if (write.kind === "overwrite") {
    emitServiceChange(engine, {
      hook: "service:removed",
      key,
      value: write.previous,
      owner: undefined,
      reason: "overwrite",
    });
  }
  if (write.kind === "created" || write.kind === "overwrite") {
    emitServiceChange(engine, {
      hook: "service:provided",
      key,
      value,
      owner: undefined,
      reason: write.kind === "created" ? "install" : "overwrite",
    });
  }
}
