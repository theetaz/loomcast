import { PAGE_SIZE_OPTIONS } from "@loomcast/contracts";
import { type PageLinkProps, Pagination } from "@loomcast/ui/components/pagination";
import { useLinkProps, useNavigate } from "@tanstack/react-router";
import { type PageSize, pageForSize, pagingSearch } from "@/lib/page-search";

export interface TablePaginationProps {
  /** The page in the address. */
  page: number;
  /** Rows per page in the address. */
  pageSize: number;
  /** The default size, left out of the address. */
  defaultSize?: PageSize;
  /** Rows in all pages, from the last answer the server gave. */
  total: number;
  pageCount: number;
  noun: readonly [singular: string, plural: string];
  /** A page is loading. */
  pending?: boolean;
  className?: string;
}

/**
 * The footer of a table read in numbered pages, bound to the address: page links push history, so
 * Back walks the pages read, and a new page size replaces it and keeps the same first row. Every
 * other search param (filters, sort) is kept. Hidden when everything fits in the smallest size.
 */
export function TablePagination({
  page,
  pageSize,
  defaultSize = 50,
  total,
  pageCount,
  noun,
  pending,
  className,
}: TablePaginationProps) {
  const navigate = useNavigate();
  if (total <= PAGE_SIZE_OPTIONS[0]) return null;

  const go = (target: number, size: number, replace: boolean) =>
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        ...pagingSearch(target, size, defaultSize),
      }),
      replace,
    });

  return (
    <Pagination
      page={page}
      pageCount={pageCount}
      total={total}
      pageSize={pageSize}
      pageSizeOptions={PAGE_SIZE_OPTIONS}
      onPageSizeChange={(size) => go(pageForSize(page, pageSize, size), size, true)}
      onJump={(target) => go(target, pageSize, false)}
      renderPageLink={(target, props) => (
        <PageLink
          key={target}
          page={target}
          pageSize={pageSize}
          defaultSize={defaultSize}
          {...props}
        />
      )}
      noun={noun}
      pending={pending ?? false}
      {...(className ? { className } : {})}
    />
  );
}

/** A link to one page of the current address, keeping its other params. */
function PageLink({
  page,
  pageSize,
  defaultSize,
  children,
  ...props
}: PageLinkProps & { page: number; pageSize: number; defaultSize: PageSize }) {
  const link = useLinkProps({
    to: ".",
    search: (prev: Record<string, unknown>) => ({
      ...prev,
      ...pagingSearch(page, pageSize, defaultSize),
    }),
  });
  return (
    <a {...link} {...props}>
      {children}
    </a>
  );
}
