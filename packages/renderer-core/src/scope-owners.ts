// packages/renderer-core/src/scope-owners.ts
/**
 * @file ScopeOwners — which scope owns a value that scopes write and give back.
 *
 * A scene factory runs before the scene it replaces ends, so two scopes can write one key at once.
 * Per host and key, the claims sit oldest first over the value the key had before the first one.
 * A scope that ends gives the key to the claim below it, if it held the newest.
 */

import type { IGwenScope } from "@gwenjs/schema";

interface Stack<V> {
  readonly base: V;
  readonly claims: Claim<V>[];
}

export class Claim<V> {
  live = true;
  constructor(
    readonly scope: IGwenScope,
    readonly stack: Stack<V>,
    public value: V,
  ) {}

  /** Record `value`; `put` gets it unless a newer scope owns the key. */
  write(value: V, put: (value: V) => void): void {
    this.value = value;
    if (!this.live || this.stack.claims.at(-1) === this) put(value);
  }
}

export class ScopeOwners<V> {
  private readonly hosts = new WeakMap<object, Map<string, Stack<V>>>();

  /** The claim of `scope` on `key` of `host` (`before`: the value now). At its end `put` gets the fallback. */
  claim(host: object, key: string, scope: IGwenScope, before: V, put: (v: V) => void): Claim<V> {
    const keys = this.hosts.get(host) ?? new Map<string, Stack<V>>();
    this.hosts.set(host, keys);
    const stack = keys.get(key) ?? { base: before, claims: [] };
    keys.set(key, stack);
    const known = stack.claims.find((claim) => claim.scope === scope);
    if (known !== undefined) return known;
    const claim = new Claim(scope, stack, before);
    stack.claims.push(claim);
    scope.onCleanup(() => {
      claim.live = false;
      const newest = stack.claims.at(-1) === claim;
      stack.claims.splice(stack.claims.indexOf(claim), 1);
      if (stack.claims.length === 0) keys.delete(key);
      const below = stack.claims.at(-1);
      if (newest) put(below === undefined ? stack.base : below.value);
    });
    return claim;
  }
}
