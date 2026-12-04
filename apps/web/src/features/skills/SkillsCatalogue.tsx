import type { SkillUsage } from "@loomcast/contracts";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PuzzleIcon } from "lucide-react";
import { useMemo } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { RelativeTime } from "@/components/RelativeTime";
import {
  type CatalogueRow,
  catalogueRows,
  isSkillName,
  skillsListQueryOptions,
  skillUsageAllQueryOptions,
  useSkillsLive,
} from "./queries";

export function itemCount(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

/**
 * Every skill and recipe in the registry with its latest version and how many items' production
 * used it, then the skill names producers reported that the registry does not have.
 */
export function SkillsCatalogue() {
  useSkillsLive();
  const skills = useQuery(skillsListQueryOptions());
  const usage = useQuery(skillUsageAllQueryOptions());
  const { rows, unregistered } = useMemo(
    () => catalogueRows(skills.data ?? [], usage.data ?? []),
    [skills.data, usage.data],
  );

  return (
    <>
      <PageHeader
        title="Agent skills"
        description="The skills and recipes agents follow when they make videos, their versions, and the videos each one helped make."
      />
      <SectionCard
        title="Registry"
        note={skills.isSuccess ? <span className="tabular-nums">{rows.length}</span> : undefined}
        flush
      >
        {skills.isPending ? (
          <CatalogueSkeleton />
        ) : skills.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load the skills"
            error={skills.error}
            onRetry={() => void skills.refetch()}
            retrying={skills.isFetching}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            size="compact"
            icon={PuzzleIcon}
            title="No skills published yet"
            description="Skills appear here once they are published with skill.publish or skills:seed. For Content Machine, run cm skills sync."
          />
        ) : (
          <Table className="table-fixed text-left">
            <caption className="sr-only">Skills in the registry</caption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col">Name</TableHead>
                <TableHead scope="col" className="hidden w-24 sm:table-cell">
                  Kind
                </TableHead>
                <TableHead scope="col" className="hidden w-24 md:table-cell">
                  Version
                </TableHead>
                <TableHead scope="col" className="hidden w-28 lg:table-cell">
                  Updated
                </TableHead>
                <TableHead scope="col" className="w-28 text-right">
                  Used in
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <CatalogueRowView key={row.skill.id} row={row} usageLoading={usage.isPending} />
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>
      {unregistered.length > 0 ? <Unregistered usage={unregistered} /> : null}
    </>
  );
}

function CatalogueRowView({ row, usageLoading }: { row: CatalogueRow; usageLoading: boolean }) {
  const { skill } = row;
  return (
    <TableRow className="relative has-[a:focus-visible]:bg-muted/50">
      <TableCell className="whitespace-normal py-3">
        <Link
          to="/skills/$name"
          params={{ name: skill.name }}
          className="font-medium text-base text-foreground outline-none after:absolute after:inset-0 after:content-['']"
        >
          {skill.name}
        </Link>
        {skill.description ? (
          <p className="line-clamp-2 text-muted-foreground text-sm">{skill.description}</p>
        ) : null}
      </TableCell>
      <TableCell className="hidden text-sm text-text-2 capitalize sm:table-cell">
        {skill.kind}
      </TableCell>
      <TableCell className="hidden text-sm text-text-2 tabular-nums md:table-cell">
        v{skill.latestVersion}
      </TableCell>
      <TableCell className="hidden text-muted-foreground text-sm lg:table-cell">
        <RelativeTime value={skill.updatedAt} />
      </TableCell>
      <TableCell className="text-right text-sm tabular-nums">
        {usageLoading ? (
          <Skeleton className="ml-auto h-3.5 w-12" />
        ) : row.items > 0 ? (
          <span className="text-foreground">{itemCount(row.items)}</span>
        ) : (
          <span className="text-muted-foreground">Unused</span>
        )}
      </TableCell>
    </TableRow>
  );
}

/** Names producers reported as skills that no registry skill has. */
function Unregistered({ usage }: { usage: readonly SkillUsage[] }) {
  return (
    <SectionCard
      title="Not in the registry"
      note="Producers reported these skills, but no version of them has been published."
      flush
    >
      <ul>
        {usage.map((entry) => (
          <li
            key={entry.name}
            className="flex min-h-12 items-center gap-3 border-divider border-t px-(--card-pad) py-2.5"
          >
            {isSkillName(entry.name) ? (
              <Link
                to="/skills/$name"
                params={{ name: entry.name }}
                className="min-w-0 truncate rounded-sm text-base text-foreground underline decoration-border underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {entry.name}
              </Link>
            ) : (
              <span className="min-w-0 truncate text-base text-foreground">{entry.name}</span>
            )}
            <span className="ml-auto shrink-0 text-muted-foreground text-sm tabular-nums">
              {itemCount(entry.items)}, last <RelativeTime value={entry.lastUsedAt} />
            </span>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

function CatalogueSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col">
      {[0, 1, 2, 3].map((row) => (
        <div
          key={row}
          className="flex h-16 items-center gap-3 border-divider border-t px-(--card-pad)"
        >
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="ml-auto h-3.5 w-16" />
        </div>
      ))}
    </div>
  );
}
