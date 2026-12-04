import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { FileTextIcon } from "lucide-react";
import type { ReactNode } from "react";
import { RelativeTime } from "@/components/RelativeTime";
import { kbEntryQueryOptions } from "@/features/kb/queries";
import { kbEntryPath } from "../links";
import { HrefLink } from "../shell/HrefLink";

/**
 * "Report": the newest page report note in the knowledge base, written from the stored rows at
 * the end of a scan, with the way to write a new one.
 */
export function ReportCard({
  entryId,
  workspaceSlug,
  action,
}: {
  entryId: string | null;
  workspaceSlug: string;
  /** "Write a new report". */
  action?: ReactNode;
}) {
  const entry = useQuery({ ...kbEntryQueryOptions(entryId ?? ""), enabled: entryId !== null });
  return (
    <SectionCard title="Report" action={action}>
      {entryId === null ? (
        <p className="text-muted-foreground text-sm">
          No report yet. A scan writes one to the knowledge base when it ends.
        </p>
      ) : (
        <div className="flex min-h-10 items-center gap-3">
          <FileTextIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-col">
            <HrefLink
              href={kbEntryPath(workspaceSlug, entryId)}
              className="truncate font-medium text-foreground text-sm hover:underline"
            >
              {entry.data?.title ?? "Open the latest report"}
            </HrefLink>
            {entry.data ? (
              <span className="text-muted-foreground text-xs">
                Updated <RelativeTime value={entry.data.updatedAt} format="relative" />
              </span>
            ) : entry.isPending ? (
              <Skeleton aria-hidden="true" className="mt-1 h-3 w-24" />
            ) : null}
          </div>
        </div>
      )}
    </SectionCard>
  );
}
