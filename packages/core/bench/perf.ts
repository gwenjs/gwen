/**
 * Returns `specMs * multiplier` when running in CI, otherwise `specMs`.
 * Spec values stay readable; CI runners get headroom.
 *
 * @example
 * expect(elapsed).toBeLessThan(ciThreshold(5))       // 5ms local, 50ms CI
 * expect(elapsed).toBeLessThan(ciThreshold(0.5, 20)) // 0.5ms local, 10ms CI
 */
export function ciThreshold(specMs: number, multiplier = 10): number {
  return process.env.CI ? specMs * multiplier : specMs;
}

/**
 * Prints the measure of a gate and its limit, for the CI log. The test still asserts the limit.
 *
 * @example
 * reportGate("tween tick", elapsed, ciThreshold(5)) // gate tween tick: 1.204 < 50 green
 */
export function reportGate(name: string, measured: number, limit: number, op: "<" | "<=" = "<") {
  const green = op === "<" ? measured < limit : measured <= limit;
  const colour = green ? "green" : "red";
  process.stdout.write(`gate ${name}: ${measured.toFixed(3)} ${op} ${limit} ${colour}\n`);
}
