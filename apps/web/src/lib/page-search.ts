import { MAX_PAGE_NUMBER, type OffsetPage, PAGE_SIZE_OPTIONS } from "@loomcast/contracts";
import {
  keepPreviousData,
  type QueryKey,
  type UseQueryOptions,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { z } from "zod";

/** Rows per page a table offers. */
export type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];

/**
 * `page` in the address: a 1-based page number. A bad value (`page=0`, `page=abc`) is dropped, so
 * an edited link still opens, on the first page.
 */
export const pageParam = z.number().int().min(1).max(MAX_PAGE_NUMBER).optional().catch(undefined);

/** `size` in the address: one of the offered page sizes; anything else is dropped. */
export const sizeParam = z
  .union(PAGE_SIZE_OPTIONS.map((size) => z.literal(size)) as [z.ZodLiteral<PageSize>])
  .optional()
  .catch(undefined);

/** The paging part of a table's search params. */
export interface PageSearch {
  page?: number | undefined;
  size?: PageSize | undefined;
}

/** The page and size a search asks for, with the defaults filled in. */
export function pageOf(search: PageSearch, defaultSize: PageSize = 50) {
  return { page: search.page ?? 1, pageSize: search.size ?? defaultSize };
}

/**
 * The paging params for the address: defaults are left out, so plain links stay plain. Used by
 * every link and navigation that changes the page or size.
 */
export function pagingSearch(
  page: number,
  size: number,
  defaultSize: PageSize = 50,
): { page: number | undefined; size: PageSize | undefined } {
  return {
    page: page === 1 ? undefined : page,
    size: size === defaultSize ? undefined : (size as PageSize),
  };
}

/**
 * The page that keeps the same first row when the page size changes, so the reader stays where
 * they were.
 */
export function pageForSize(page: number, oldSize: number, newSize: number): number {
  return Math.floor(((page - 1) * oldSize) / newSize) + 1;
}

/**
 * One numbered page of a server list, read by `optionsFor(page)`. While another page loads, the
 * previous one stays (`isPlaceholderData`). When the server answers a different page than the
 * address asks for (past the end after deletes, or a narrower filter), the address is replaced
 * with it. Once a page settles, the next one is fetched ahead.
 */
export function usePagedQuery<P extends OffsetPage<unknown>, K extends QueryKey>(
  optionsFor: (page: number) => UseQueryOptions<P, Error, P, K>,
  page: number,
) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const query = useQuery({ ...optionsFor(page), placeholderData: keepPreviousData });
  const settled = query.data !== undefined && !query.isPlaceholderData ? query.data : null;

  const answered = settled?.page;
  useEffect(() => {
    if (answered === undefined || answered === page) return;
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        page: answered === 1 ? undefined : answered,
      }),
      replace: true,
    });
  }, [answered, page, navigate]);

  const nextPage =
    settled && settled.page === page && page < settled.pageCount ? page + 1 : undefined;
  // `optionsFor` is rebuilt every render, so it is read through a ref; the page decides.
  const optionsRef = useRef(optionsFor);
  optionsRef.current = optionsFor;
  useEffect(() => {
    if (nextPage === undefined) return;
    const timer = setTimeout(
      () => void queryClient.prefetchQuery(optionsRef.current(nextPage)),
      1_000,
    );
    return () => clearTimeout(timer);
  }, [nextPage, queryClient]);

  return query;
}
