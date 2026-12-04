import { PROGRESS_STEP_LABELS, type StudioProject } from "@loomcast/contracts";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import type { ReactNode } from "react";
import { RelativeTime } from "@/components/RelativeTime";
import { HEALTH_LABELS } from "./format";
import { RunChip, StageDots } from "./ProjectCard";

const COLUMNS = ["Title", "Stage", "Health", "Sources", "Runs", "Outputs", "Updated"] as const;

/** The projects as table rows: one line each, numbers right-aligned. */
export function ProjectsTable({
  projects,
  title,
}: {
  projects: readonly StudioProject[];
  /** The title cell's content, such as a link to the project. */
  title?: (project: StudioProject) => ReactNode;
}) {
  return (
    <Table aria-label="Projects">
      <ProjectsTableHeader />
      <TableBody>
        {projects.map((project) => (
          <TableRow key={project.id}>
            <TableCell className="max-w-80 min-w-48">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="truncate font-medium text-foreground">
                  {title ? title(project) : project.title}
                </span>
                {project.activeRun ? <RunChip run={project.activeRun} className="w-fit" /> : null}
              </div>
            </TableCell>
            <TableCell className="min-w-40">
              <div className="flex items-center gap-2">
                <StageDots pipeline={project.pipeline} className="w-20 flex-none" />
                <span>{PROGRESS_STEP_LABELS[project.stage]}</span>
              </div>
            </TableCell>
            <TableCell>{HEALTH_LABELS[project.health]}</TableCell>
            <TableCell className="text-right tabular-nums">{project.counts.sources}</TableCell>
            <TableCell className="text-right tabular-nums">{project.counts.runs}</TableCell>
            <TableCell className="text-right tabular-nums">{project.itemIds.length}</TableCell>
            <TableCell className="text-muted-foreground">
              <RelativeTime value={project.updatedAt} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ProjectsTableHeader() {
  return (
    <TableHeader>
      <TableRow>
        {COLUMNS.map((column) => (
          <TableHead
            key={column}
            className={
              column === "Sources" || column === "Runs" || column === "Outputs"
                ? "text-right"
                : undefined
            }
          >
            {column}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  );
}

/** The table's placeholder: the header and `rows` rows of a loaded row's height. */
export function ProjectsTableSkeleton({ rows }: { rows: number }) {
  return (
    <Table aria-hidden="true">
      <ProjectsTableHeader />
      <TableBody>
        {Array.from({ length: rows }, (_, index) => (
          <TableRow key={index}>
            <TableCell>
              <Skeleton className="h-5 w-48" />
            </TableCell>
            <TableCell>
              <Skeleton className="h-5 w-32" />
            </TableCell>
            {Array.from({ length: 5 }, (_, cell) => (
              <TableCell key={cell}>
                <Skeleton className="h-5 w-10" />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
