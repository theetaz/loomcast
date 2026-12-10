import { createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";
import { z } from "zod";
import { StorageSettings } from "@/features/storage-archive/StorageSettings";
import { pageParam, sizeParam } from "@/lib/page-search";
import { useTitle } from "@/lib/use-title";

/**
 * `?drive=connected` or `?drive_error=<code>` on the return from Google, stripped once handled.
 * `page` and `size` page the archive runs.
 */
const StorageSearchSchema = z.object({
  drive: z.literal("connected").optional().catch(undefined),
  drive_error: z.string().max(64).optional().catch(undefined),
  page: pageParam,
  size: sizeParam,
});

export const Route = createFileRoute("/_app/settings/storage")({
  validateSearch: StorageSearchSchema,
  staticData: { breadcrumb: "Storage & archive" },
  component: StoragePage,
});

function StoragePage() {
  useTitle("Storage & archive");
  const { drive, drive_error, page, size } = Route.useSearch();
  const navigate = Route.useNavigate();
  const clearReturn = useCallback(
    () =>
      void navigate({
        search: (previous) => ({ ...previous, drive: undefined, drive_error: undefined }),
        replace: true,
      }),
    [navigate],
  );
  return (
    <StorageSettings
      search={{ drive, drive_error }}
      clearReturn={clearReturn}
      paging={{ page, size }}
    />
  );
}
