/**
 * The contract of an entry against the `gwen` field of its package. It imports nothing: the
 * conformance job of gwenjs/gwen reads this file alone, with no install. Keep its path, its
 * export and the shape of its result.
 */

const lists = (value) => [...new Set(Array.isArray(value) ? value : [])].sort()
const showList = (value) => `[${lists(value).join(', ')}]`
const showName = (value) => (value === undefined ? 'none' : JSON.stringify(value))

/**
 * The fields that differ. An absent list is an empty one.
 * @param {{ provides?: string[], requires?: object, hookNamespace?: string }} entry
 * @param {{ provides?: string[], requires?: object, hookNamespace?: string }} [gwen]
 * @returns {{ key: string, published: string, declared: string }[]}
 */
export function contractDiffs(entry, gwen) {
  const diffs = [
    ['provides', gwen?.provides, entry.provides],
    ['requires.plugins', gwen?.requires?.plugins, entry.requires?.plugins],
    ['requires.services', gwen?.requires?.services, entry.requires?.services],
    ['requires.optional', gwen?.requires?.optional, entry.requires?.optional],
  ]
    .filter(([, published, declared]) => JSON.stringify(lists(published)) !== JSON.stringify(lists(declared)))
    .map(([key, published, declared]) => ({ key, published: showList(published), declared: showList(declared) }))
  if (gwen?.hookNamespace !== entry.hookNamespace) {
    diffs.push({ key: 'hookNamespace', published: showName(gwen?.hookNamespace), declared: showName(entry.hookNamespace) })
  }
  return diffs
}
