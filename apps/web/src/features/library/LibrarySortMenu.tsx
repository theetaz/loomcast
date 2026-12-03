import { CONTENT_SORT_KEYS } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";
import { DEFAULT_DIRECTION } from "./items";
import { type LibrarySort, type LibrarySortKey, parseSort, SORT_LABELS } from "./search";

/**
 * The sort for views without column headers (grid and board): a key, which takes its usual
 * direction, and the order, which flips it.
 */
export function LibrarySortMenu({
  sort,
  onSortChange,
}: {
  sort: LibrarySort;
  onSortChange: (next: LibrarySort) => void;
}) {
  const { key, descending } = parseSort(sort);
  const Arrow = descending ? ArrowDownIcon : ArrowUpIcon;
  const order = descending ? "descending" : "ascending";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`Sort: ${SORT_LABELS[key]}, ${order}`}>
          <ArrowUpDownIcon aria-hidden="true" />
          <span className="max-sm:hidden">{SORT_LABELS[key]}</span>
          <Arrow aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuLabel>Sort by</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={key}
          onValueChange={(value) => {
            const next = value as LibrarySortKey;
            onSortChange((DEFAULT_DIRECTION[next] === "desc" ? `-${next}` : next) as LibrarySort);
          }}
        >
          {CONTENT_SORT_KEYS.map((entry) => (
            <DropdownMenuRadioItem key={entry} value={entry}>
              {SORT_LABELS[entry]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Order</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={order}
          onValueChange={(value) =>
            onSortChange((value === "descending" ? `-${key}` : key) as LibrarySort)
          }
        >
          <DropdownMenuRadioItem value="ascending">Ascending</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="descending">Descending</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
