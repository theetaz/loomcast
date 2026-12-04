import { DEFAULT_PAGE_SIZE, type OffsetPage, type OffsetPageQuery } from "@loomcast/contracts";
import type { Database } from "@loomcast/db";
import type { Transaction } from "./db";

/** How many pages `total` rows fill at `pageSize`; an empty list is one (empty) page. */
export function pageCountOf(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/**
 * Reads one numbered page: counts the rows, then selects the page's rows, both in one read-only
 * repeatable-read transaction so the page always agrees with its total. A page past the end
 * answers the last page, and the result's `page` says which one that is.
 *
 * `select` must order its rows by a unique key so pages neither repeat nor skip rows.
 */
export async function paginate<T>(
  db: Database,
  query: OffsetPageQuery,
  count: (tx: Transaction) => Promise<number>,
  select: (tx: Transaction, window: { limit: number; offset: number }) => Promise<T[]>,
): Promise<OffsetPage<T>> {
  const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
  return db.transaction(
    async (tx) => {
      const total = await count(tx);
      const pageCount = pageCountOf(total, pageSize);
      const page = Math.min(query.page ?? 1, pageCount);
      const items =
        total === 0 ? [] : await select(tx, { limit: pageSize, offset: (page - 1) * pageSize });
      return { items, total, page, pageSize, pageCount };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
