import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { cn } from "../lib/cn";
import { buttonVariants } from "./button";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

/** A page number, or a gap of hidden pages before (`start`) or after (`end`) the current one. */
export type PageSlot = number | "gap-start" | "gap-end";

/**
 * The page numbers to show for `page` of `pageCount` in at most `slots` places (5 or more): the
 * first and last pages always, the current page with its neighbours, and a gap for the pages
 * between. The count of places stays the same as the page moves, so the strip never changes width.
 */
export function pageWindow(page: number, pageCount: number, slots = 7): PageSlot[] {
  if (pageCount <= slots) {
    return Array.from({ length: pageCount }, (_, index) => index + 1);
  }
  // Places for the pages between the two ends and their gaps.
  const inner = slots - 2;
  const near = inner - 1;
  if (page <= near) {
    return [...range(1, near + 1), "gap-end", pageCount];
  }
  if (page > pageCount - near) {
    return [1, "gap-start", ...range(pageCount - near, pageCount)];
  }
  const around = Math.floor((inner - 2) / 2);
  return [1, "gap-start", ...range(page - around, page + around), "gap-end", pageCount];
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

const numberFormat = new Intl.NumberFormat();

/** "101–150 of 1,523 videos", or "40 videos" when they fit on one page. */
export function pageRangeText(
  page: number,
  pageSize: number,
  total: number,
  noun: readonly [singular: string, plural: string],
): string {
  const word = total === 1 ? noun[0] : noun[1];
  if (total <= pageSize) {
    return `${numberFormat.format(total)} ${word}`;
  }
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return `${numberFormat.format(first)}–${numberFormat.format(last)} of ${numberFormat.format(total)} ${word}`;
}

export interface PageLinkProps {
  children: ReactNode;
  className: string;
  "aria-label": string;
  "aria-current"?: "page";
}

export interface PaginationProps {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  /** Rows-per-page choices; omit to hide the select. */
  pageSizeOptions?: readonly number[];
  onPageSizeChange?: (size: number) => void;
  /** Renders a link to a page, so pages open in new tabs and can be copied. */
  renderPageLink: (page: number, props: PageLinkProps) => ReactNode;
  /** Goes to a page typed into "Go to page". */
  onJump: (page: number) => void;
  /** What is counted: `["video", "videos"]`. */
  noun: readonly [singular: string, plural: string];
  /** A page is loading. */
  pending?: boolean;
  className?: string;
}

const linkClass = cn(
  buttonVariants({ variant: "ghost", size: "icon-sm" }),
  "min-w-(--control-h-sm) w-auto px-1.5 tabular-nums text-text-2",
);
const currentClass = "bg-accent font-medium text-foreground";
const edgeClass = cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "max-sm:size-11");
const disabledEdgeClass = cn(edgeClass, "pointer-events-none opacity-40");

/**
 * A footer for a table read in numbered pages: the range shown on the left, previous, page and
 * next links in the middle, and a per-page select on the right. Gaps open a small "Go to page" box. Phones get previous and next
 * with "Page 3 of 31" between them instead of page numbers. Presentational: the caller renders the
 * links (`renderPageLink`) and decides where they lead.
 */
export function Pagination({
  page,
  pageCount,
  total,
  pageSize,
  pageSizeOptions,
  onPageSizeChange,
  renderPageLink,
  onJump,
  noun,
  pending = false,
  className,
}: PaginationProps) {
  const sizeId = useId();
  const multiPage = pageCount > 1;

  const edge = (target: number, label: string, icon: ReactNode) =>
    target < 1 || target > pageCount ? (
      <span className={disabledEdgeClass}>
        {icon}
        <span className="sr-only">{label}, unavailable</span>
      </span>
    ) : (
      renderPageLink(target, { children: icon, className: edgeClass, "aria-label": label })
    );

  const slots = (count: number) =>
    pageWindow(page, pageCount, count).map((slot) =>
      typeof slot === "number" ? (
        <li key={slot}>
          {renderPageLink(slot, {
            children: slot,
            className: cn(linkClass, slot === page && currentClass),
            "aria-label":
              slot === page
                ? `Page ${slot}, current page`
                : slot === pageCount
                  ? `Last page, ${slot}`
                  : `Page ${slot}`,
            ...(slot === page ? { "aria-current": "page" as const } : {}),
          })}
        </li>
      ) : (
        <li key={slot}>
          <JumpToPage pageCount={pageCount} onJump={onJump}>
            <button type="button" aria-label="Go to page" className={linkClass}>
              …
            </button>
          </JumpToPage>
        </li>
      ),
    );

  return (
    <nav
      aria-label={`Pagination, ${noun[1]}`}
      aria-busy={pending || undefined}
      className={cn(
        // The range on the left, the page links in the middle and the page size on the right.
        // Phones put the range and the size on one row and the page links under them.
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-t px-(--card-pad) py-2 text-muted-foreground text-sm tabular-nums sm:min-h-11 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:py-1.5",
        className,
      )}
    >
      <p className="min-w-0 truncate">{pageRangeText(page, pageSize, total, noun)}</p>

      {multiPage ? (
        <div className="col-span-2 flex w-full items-center justify-between gap-1 sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:w-auto sm:justify-center">
          {edge(page - 1, "Previous page", <ChevronLeftIcon aria-hidden="true" />)}
          <ul className="hidden items-center gap-0.5 sm:flex lg:hidden">{slots(5)}</ul>
          <ul className="hidden items-center gap-0.5 lg:flex">{slots(7)}</ul>
          <JumpToPage pageCount={pageCount} onJump={onJump}>
            <button
              type="button"
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                "h-11 text-text-2 sm:hidden",
              )}
            >
              Page {page} of {pageCount}
            </button>
          </JumpToPage>
          {edge(page + 1, "Next page", <ChevronRightIcon aria-hidden="true" />)}
        </div>
      ) : null}
      {pageSizeOptions && onPageSizeChange ? (
        <div className="col-start-2 row-start-1 flex shrink-0 items-center gap-2 justify-self-end sm:col-start-3">
          <label htmlFor={sizeId} className="text-sm">
            Per page
          </label>
          <Select
            value={String(pageSize)}
            onValueChange={(value) => onPageSizeChange(Number(value))}
          >
            <SelectTrigger id={sizeId} size="sm" className="w-18">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {pageSizeOptions.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </nav>
  );
}

/** A small box to type a page number into; Enter goes there, clamped to the pages there are. */
function JumpToPage({
  pageCount,
  onJump,
  children,
}: {
  pageCount: number;
  onJump: (page: number) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const inputId = useId();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const wanted = Number.parseInt(value, 10);
    if (Number.isNaN(wanted)) return;
    onJump(Math.min(Math.max(wanted, 1), pageCount));
    setOpen(false);
    setValue("");
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="center" className="w-48 p-2">
        <form onSubmit={submit} className="flex items-center gap-2">
          <label htmlFor={inputId} className="sr-only">
            Go to page, 1 to {pageCount}
          </label>
          <Input
            id={inputId}
            type="number"
            inputMode="numeric"
            min={1}
            max={pageCount}
            placeholder={`1–${pageCount}`}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="h-(--control-h-sm) tabular-nums"
            autoFocus
          />
          <button type="submit" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
            Go
          </button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
