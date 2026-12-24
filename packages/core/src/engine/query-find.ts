/** The searches of a chunk query: `first`, `find` and `some`. */
import { GwenError, type ComponentDef, type EntityId, type QueryChunk } from "@gwenjs/schema";
import { CoreErrorCodes } from "../errors.generated.js";

type RowTest<C extends readonly ComponentDef[]> = (chunk: QueryChunk<C>, row: number) => boolean;

/** `CORE:QUERY_INVALID`, named after the public call that refused. */
export function queryInvalid(composable?: string): GwenError {
  const context = composable === undefined ? {} : { composable };
  return new GwenError(CoreErrorCodes.QUERY_INVALID, "Query is invalid.", context);
}

const everyRow = (): boolean => true;

/** One chunk loop per search, so a match or a throw closes it. Chunks hold no dormant row. */
export abstract class SearchableQuery<C extends readonly ComponentDef[]> {
  released = false;
  abstract [Symbol.iterator](): Iterator<QueryChunk<C>>;

  first(): EntityId | undefined {
    return this.search("Query.first", everyRow);
  }

  find(test: RowTest<C>): EntityId | undefined {
    return this.search("Query.find", test);
  }

  some(test: RowTest<C>): boolean {
    return this.search("Query.some", test) !== undefined;
  }

  private search(composable: string, test: RowTest<C>): EntityId | undefined {
    if (this.released) throw queryInvalid(composable);
    for (const chunk of this) {
      const count = chunk.count;
      for (let row = 0; row < count; row += 1) {
        const hit = test(chunk, row);
        if (this.released) throw queryInvalid(composable); // `test` released this query.
        if (hit) return chunk.entityId(row);
      }
    }
    return undefined;
  }
}
