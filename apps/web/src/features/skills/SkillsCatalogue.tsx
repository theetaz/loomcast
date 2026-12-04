import type { SkillCatalogEntry, Workspace } from "@loomcast/contracts";
import { Badge } from "@loomcast/ui/components/badge";
import { Button } from "@loomcast/ui/components/button";
import { Input } from "@loomcast/ui/components/input";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { Toggle } from "@loomcast/ui/components/toggle";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  FilterXIcon,
  LayoutGridIcon,
  PuzzleIcon,
  Rows3Icon,
  SearchIcon,
  SparklesIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { RelativeTime } from "@/components/RelativeTime";
import { Poster } from "@/features/review-queue/Poster";
import { SkillsSectionNav } from "@/features/skill-drafts/SkillsSectionNav";
import {
  DEFAULT_SKILL_FILTER,
  filterSkills,
  groupCounts,
  isCustomSkill,
  isFiltered,
  isUsableSkill,
  SKILL_GROUP_FILTERS,
  SKILL_GROUP_LABELS,
  SKILL_OUTPUT_LABELS,
  SKILL_SCOPE_LABELS,
  type SkillFilter,
  type SkillGroupFilter,
  type SkillScopeFilter,
  stageSpan,
  toolLabel,
  typesOfGroup,
} from "./catalogue";
import { HowToAddSkill } from "./HowToAddSkill";
import { SkillLink } from "./links";
import { skillCatalogQueryOptions, useSkillsLive } from "./queries";

export function itemCount(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

/** Cards of one size: as many 20rem columns as fit, so rows always end level. */
const CARD_GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(20rem,100%),1fr))] gap-(--grid-gap)";

/** The address that opens the New project dialog with a skill chosen (Studio > Projects). */
export function skillUseHref(workspaceSlug: string, name: string): string {
  return `/w/${workspaceSlug}/studio/projects?new=1&skill=${encodeURIComponent(name)}`;
}

/**
 * The Skills catalogue: what each skill produces, with samples, as cards or a table. In a
 * workspace it reads that workspace's usage and sample strips and offers Use, which starts a
 * project with the skill; outside one it lists every skill.
 */
export function SkillsCatalogue({
  workspace = null,
}: {
  workspace?: Pick<Workspace, "id" | "slug" | "status"> | null;
}) {
  useSkillsLive();
  const query = useQuery(skillCatalogQueryOptions(workspace?.id ?? null));
  const defaultScope: SkillScopeFilter = workspace ? "here" : "all";
  const [filter, setFilter] = useState<SkillFilter>({
    ...DEFAULT_SKILL_FILTER,
    scope: defaultScope,
  });
  const [view, setView] = useState<"cards" | "table">("cards");
  const slug = workspace?.slug ?? null;
  const entries = query.data ?? [];
  const shown = useMemo(() => filterSkills(entries, filter, slug), [entries, filter, slug]);
  const counts = useMemo(() => groupCounts(entries, filter, slug), [entries, filter, slug]);
  const update = (next: Partial<SkillFilter>) => setFilter((current) => ({ ...current, ...next }));
  const clear = () => setFilter({ ...DEFAULT_SKILL_FILTER, scope: defaultScope });
  const types = typesOfGroup(filter.group);
  const canUse = workspace !== null && workspace.status === "active";

  return (
    <>
      <PageHeader
        title="Skills"
        description="What each skill produces, with samples. Use one to start a project."
        actions={<HowToAddSkill />}
      />
      {workspace ? <SkillsSectionNav workspace={workspace} /> : null}
      <div className="flex flex-col gap-3">
        <ScrollArea orientation="horizontal" className="-mx-1 max-w-full shrink-0 px-1">
          <ToggleGroup
            type="single"
            aria-label="Produces"
            value={filter.group}
            onValueChange={(value) => {
              if (value) update({ group: value as SkillGroupFilter, type: null });
            }}
            className="w-max"
          >
            {SKILL_GROUP_FILTERS.map((group) => (
              <ToggleGroupItem
                key={group}
                value={group}
                aria-label={
                  query.isSuccess
                    ? `${SKILL_GROUP_LABELS[group]}, ${counts[group]}`
                    : SKILL_GROUP_LABELS[group]
                }
                className={cn(
                  "flex-none gap-1.5 px-2.5",
                  query.isSuccess && counts[group] === 0 && "opacity-60",
                )}
              >
                {SKILL_GROUP_LABELS[group]}
                <span
                  className={cn(
                    "text-muted-foreground text-xs tabular-nums",
                    !query.isSuccess && "invisible",
                  )}
                >
                  {query.isSuccess ? counts[group] : 0}
                </span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </ScrollArea>
        {types.length > 0 ? (
          <ScrollArea orientation="horizontal" className="-mx-1 max-w-full shrink-0 px-1">
            <ToggleGroup
              type="single"
              aria-label="Type"
              value={filter.type ?? ""}
              onValueChange={(value) =>
                update({ type: value ? (value as SkillFilter["type"]) : null })
              }
              className="w-max"
            >
              {types.map((type) => (
                <ToggleGroupItem key={type} value={type} className="flex-none px-2.5">
                  {SKILL_OUTPUT_LABELS[type]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </ScrollArea>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="relative w-full sm:w-64">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label="Search skills"
              placeholder="Search skills"
              value={filter.q}
              onChange={(event) => update({ q: event.target.value })}
              className="pl-8"
            />
          </div>
          <Select
            value={filter.scope}
            onValueChange={(value) => update({ scope: value as SkillScopeFilter })}
          >
            <SelectTrigger aria-label="Scope" className="w-auto min-w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(workspace
                ? (["here", "all", "vendor"] as const)
                : (["all", "vendor"] as const)
              ).map((scope) => (
                <SelectItem key={scope} value={scope}>
                  {SKILL_SCOPE_LABELS[scope]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {workspace ? (
            <Toggle
              variant="outline"
              pressed={filter.usedHere}
              onPressedChange={(pressed) => update({ usedHere: pressed })}
            >
              Used here
            </Toggle>
          ) : null}
          <ToggleGroup
            type="single"
            value={view}
            onValueChange={(value) => {
              if (value) setView(value as "cards" | "table");
            }}
            aria-label="View"
            className="ml-auto"
          >
            <ToggleGroupItem value="cards" title="Cards">
              <LayoutGridIcon aria-hidden="true" />
              <span className="max-sm:sr-only">Cards</span>
            </ToggleGroupItem>
            <ToggleGroupItem value="table" title="Table">
              <Rows3Icon aria-hidden="true" />
              <span className="max-sm:sr-only">Table</span>
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>
      {query.isPending ? (
        <CatalogueSkeleton />
      ) : query.isError ? (
        <ErrorState
          title="Couldn't load the skills"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={PuzzleIcon}
          title="No skills published yet"
          description="Skills appear here once they are published. On the studio Mac, run cm skills sync --yes."
          action={<HowToAddSkill variant="outline" />}
        />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={FilterXIcon}
          title="No skill matches"
          description="Try another group, scope or fewer words."
          action={
            isFiltered(filter, defaultScope) ? (
              <Button variant="outline" onClick={clear}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : view === "cards" ? (
        <ul aria-label="Skills" className={CARD_GRID}>
          {shown.map((entry) => (
            <SkillCard
              key={entry.id}
              entry={entry}
              workspaceSlug={slug}
              canUse={canUse}
              showUsage={workspace !== null}
            />
          ))}
        </ul>
      ) : (
        <SkillsTable entries={shown} />
      )}
    </>
  );
}

/** One skill as a card of fixed parts, so every card in a row is the same height. */
function SkillCard({
  entry,
  workspaceSlug,
  canUse,
  showUsage,
}: {
  entry: SkillCatalogEntry;
  workspaceSlug: string | null;
  canUse: boolean;
  showUsage: boolean;
}) {
  const span = stageSpan(entry.stages);
  return (
    <li
      data-skill={entry.name}
      className="relative flex h-full min-w-0 flex-col gap-2.5 rounded-xl bg-card p-(--card-pad) shadow-card has-[a[data-card-link]:focus-visible]:ring-2 has-[a[data-card-link]:focus-visible]:ring-ring"
    >
      <div className="flex min-w-0 items-center gap-2 text-xs">
        <span className="min-w-0 truncate text-muted-foreground">
          {entry.produces ? (
            <>
              <span className="font-medium text-text-2 uppercase tracking-wide">
                {SKILL_OUTPUT_LABELS[entry.produces.type]}
              </span>
              {" · "}
              {entry.produces.label}
            </>
          ) : (
            "Not declared"
          )}
        </span>
        {isCustomSkill(entry) ? (
          <Badge variant="secondary" className="ml-auto shrink-0">
            Custom
          </Badge>
        ) : null}
      </div>
      <div className="flex min-w-0 items-baseline gap-2">
        <SkillLink
          name={entry.name}
          data-card-link=""
          className="min-w-0 truncate font-medium font-mono text-foreground text-sm outline-none after:absolute after:inset-0 after:rounded-xl after:content-['']"
        >
          {entry.name}
        </SkillLink>
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          v{entry.latestVersion}
        </span>
      </div>
      <p className="line-clamp-2 min-h-[2lh] text-sm text-text-2">
        {entry.description ?? "No description."}
      </p>
      <SampleStrip entry={entry} />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Stages</dt>
        <dd className="truncate text-text-2">{span ?? "n/a"}</dd>
        <dt className="text-muted-foreground">Tools</dt>
        <dd className="truncate text-text-2">
          {entry.tools.length > 0 ? entry.tools.map(toolLabel).join(" · ") : "n/a"}
        </dd>
      </dl>
      <div className="mt-auto flex min-h-(--control-h-sm) items-center gap-2 pt-1 text-muted-foreground text-xs">
        <span className="min-w-0 truncate tabular-nums">
          {showUsage ? (
            entry.usage && entry.usage.items > 0 ? (
              <>
                {itemCount(entry.usage.items)}
                {entry.usage.lastUsedAt ? (
                  <>
                    {" · last used "}
                    <RelativeTime value={entry.usage.lastUsedAt} />
                  </>
                ) : null}
              </>
            ) : (
              "Not used here yet"
            )
          ) : (
            <>
              Updated <RelativeTime value={entry.updatedAt} />
            </>
          )}
        </span>
        {canUse && workspaceSlug !== null && isUsableSkill(entry) ? (
          <UseButton name={entry.name} workspaceSlug={workspaceSlug} />
        ) : null}
      </div>
    </li>
  );
}

function UseButton({ name, workspaceSlug }: { name: string; workspaceSlug: string }) {
  const navigate = useNavigate();
  const href = skillUseHref(workspaceSlug, name);
  return (
    <Button
      size="sm"
      variant="outline"
      aria-label={`Use ${name}`}
      // Above the card's stretched link.
      className="relative z-10 ml-auto"
      onClick={() => void navigate({ href })}
    >
      <SparklesIcon aria-hidden="true" />
      Use
    </Button>
  );
}

/**
 * The strip of samples at one fixed height: up to four produced items, a short excerpt of a
 * declared text sample, or a quiet line when there is none yet.
 */
export function SampleStrip({ entry }: { entry: SkillCatalogEntry }) {
  const strip = entry.sampleStrip;
  const thumbs = strip?.thumbnails ?? [];
  const extra = strip ? strip.producedCount - thumbs.length : 0;
  return (
    <div data-sample-strip="" className="flex h-20 min-w-0 items-stretch gap-1.5 overflow-hidden">
      {thumbs.length > 0 ? (
        <>
          {thumbs.map((thumb) => (
            <Poster
              key={thumb.itemId}
              preview={thumb.preview}
              format={thumb.format}
              className="aspect-[4/5] h-full w-auto rounded-md bg-media"
            />
          ))}
          {extra > 0 ? (
            <span className="flex items-center px-1 text-muted-foreground text-xs tabular-nums">
              +{extra} made
            </span>
          ) : null}
        </>
      ) : strip?.excerpt ? (
        <p className="line-clamp-3 w-full rounded-md bg-muted px-3 py-2 text-text-2 text-xs leading-relaxed">
          {strip.excerpt}
        </p>
      ) : (
        <p className="flex w-full items-center rounded-md border border-dashed px-3 text-muted-foreground text-xs">
          No samples yet.
        </p>
      )}
    </div>
  );
}

function SkillsTable({ entries }: { entries: readonly SkillCatalogEntry[] }) {
  return (
    <div className="overflow-hidden rounded-xl bg-card shadow-card">
      <Table className="table-fixed text-left">
        <caption className="sr-only">Skills</caption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col">Skill</TableHead>
            <TableHead scope="col" className="hidden w-40 sm:table-cell">
              Produces
            </TableHead>
            <TableHead scope="col" className="hidden w-28 lg:table-cell">
              Scope
            </TableHead>
            <TableHead scope="col" className="hidden w-48 xl:table-cell">
              Stages
            </TableHead>
            <TableHead scope="col" className="hidden w-20 md:table-cell">
              Version
            </TableHead>
            <TableHead scope="col" className="w-20 text-right">
              Items
            </TableHead>
            <TableHead scope="col" className="hidden w-28 text-right md:table-cell">
              Last used
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => (
            <TableRow key={entry.id} className="relative has-[a:focus-visible]:bg-muted/50">
              <TableCell className="whitespace-normal py-3">
                <SkillLink
                  name={entry.name}
                  className="font-medium font-mono text-foreground text-sm outline-none after:absolute after:inset-0 after:content-['']"
                >
                  {entry.name}
                </SkillLink>
                {entry.description ? (
                  <p className="line-clamp-1 text-muted-foreground text-sm">{entry.description}</p>
                ) : null}
              </TableCell>
              <TableCell className="hidden truncate text-sm text-text-2 sm:table-cell">
                {entry.produces
                  ? `${SKILL_OUTPUT_LABELS[entry.produces.type]} · ${entry.produces.label}`
                  : "Not declared"}
              </TableCell>
              <TableCell className="hidden text-sm text-text-2 lg:table-cell">
                {isCustomSkill(entry) ? "Custom" : entry.scope === "vendor" ? "Vendor" : "Shared"}
              </TableCell>
              <TableCell className="hidden truncate text-sm text-text-2 xl:table-cell">
                {stageSpan(entry.stages) ?? "n/a"}
              </TableCell>
              <TableCell className="hidden text-sm text-text-2 tabular-nums md:table-cell">
                v{entry.latestVersion}
              </TableCell>
              <TableCell className="text-right text-sm tabular-nums">
                {entry.usage?.items ?? 0}
              </TableCell>
              <TableCell className="hidden text-right text-muted-foreground text-sm md:table-cell">
                {entry.usage?.lastUsedAt ? <RelativeTime value={entry.usage.lastUsedAt} /> : "n/a"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Card-sized placeholders while the catalogue loads. */
function CatalogueSkeleton() {
  return (
    <div aria-busy="true" className={CARD_GRID}>
      {[0, 1, 2, 3].map((card) => (
        <div
          key={card}
          className="flex flex-col gap-2.5 rounded-xl bg-card p-(--card-pad) shadow-card"
        >
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-3.5 w-48" />
          <div className="flex h-[2lh] flex-col justify-around text-sm">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3" />
          </div>
          <Skeleton className="h-20 w-full rounded-md" />
          <Skeleton className="h-3 w-40" />
          <Skeleton className="h-3 w-36" />
          <Skeleton className="mt-1 h-(--control-h-sm) w-full" />
        </div>
      ))}
    </div>
  );
}
