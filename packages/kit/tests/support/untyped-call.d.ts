export function callPluginWith<Result>(
  factory: (...args: never[]) => Result,
  value: unknown,
): Result;
