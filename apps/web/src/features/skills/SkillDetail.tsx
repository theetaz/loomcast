import {
  PROGRESS_STEP_LABELS,
  type SkillFile,
  type SkillUsageItem,
  type SkillVersionDetail,
  type SkillVersionSummary,
} from "@loomcast/contracts";
import { Badge } from "@loomcast/ui/components/badge";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { FileTextIcon, LoaderCircleIcon, PuzzleIcon, TriangleAlertIcon } from "lucide-react";
import { useMemo } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageState } from "@/components/layout/PageColumn";
import { PageHeader } from "@/components/PageHeader";
import { RelativeTime } from "@/components/RelativeTime";
import { useMe } from "@/features/auth/queries";
import { ItemLink } from "@/features/content-item/ItemLink";
import { Markdown } from "@/features/conversation/Markdown";
import { useOptionalCurrentWorkspace } from "@/features/workspace/current";
import { useTitle } from "@/lib/use-title";
import {
  isMarkdownPath,
  skillDetailQueryOptions,
  skillUsageQueryOptions,
  skillVersionsQueryOptions,
  sortSkillFiles,
  useSkillsLive,
} from "./queries";
import { manifestMeta, SkillFacts, SkillSamplesSection } from "./SkillSamples";
import { itemCount } from "./SkillsCatalogue";

export interface SkillDetailProps {
  name: string;
  /** The version shown; the latest when left out. */
  version?: number;
  /** The file shown; `SKILL.md` (else the first file) when left out. */
  file?: string;
  onSelect: (selection: { version?: number; file?: string }) => void;
}

/** Who published a version, as the signed-in user can tell. */
export function publisherLabel(publishedByUser: string | null, meId: string): string {
  if (publishedByUser === null) return "An access token";
  return publishedByUser === meId ? "You" : "Another user";
}

const bytesFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${bytesFormat.format(bytes / 1024)} KB`;
}

/** One skill: its files at a version, every version with its changelog, and where it was used. */
export function SkillDetail({ name, version, file, onSelect }: SkillDetailProps) {
  useTitle(`${name} · Skills`);
  useSkillsLive();
  const detail = useQuery(skillDetailQueryOptions(name, version));
  const latest = useQuery(skillDetailQueryOptions(name));
  const versions = useQuery(skillVersionsQueryOptions(name));
  const usage = useQuery(skillUsageQueryOptions(name));
  const workspace = useOptionalCurrentWorkspace();

  if (detail.isError) {
    return (
      <PageState>
        <ErrorState
          title="Couldn't load the skill"
          error={detail.error}
          onRetry={() => void detail.refetch()}
          retrying={detail.isFetching}
        />
      </PageState>
    );
  }

  const shown = detail.data;
  const description = latest.data ? descriptionOf(latest.data) : null;

  return (
    <>
      <PageHeader
        title={<span className="font-mono">{name}</span>}
        description={
          detail.isPending
            ? null
            : shown === null
              ? "Producers reported this skill, but no version of it has been published."
              : description
        }
        actions={
          shown ? (
            <>
              <Badge variant={shown.kind === "recipe" ? "default" : "secondary"}>
                {shown.kind}
              </Badge>
              {latest.data ? <Badge variant="outline">Latest v{latest.data.version}</Badge> : null}
            </>
          ) : null
        }
      />
      {detail.isPending ? (
        <Skeleton aria-busy="true" className="h-80 rounded-xl" />
      ) : !shown ? null : (
        // One stretching card each side, so the two columns always end level.
        <div
          data-skill-layout=""
          className="grid items-stretch gap-(--grid-gap) lg:grid-cols-[minmax(0,1fr)_var(--rail-w)]"
        >
          <div className="flex h-full min-w-0 flex-col overflow-hidden rounded-xl bg-card shadow-card">
            <SkillSamplesSection name={name} workspaceId={workspace?.id ?? null} />
            <FileViewer
              detail={shown}
              file={file}
              isLatest={latest.data?.version === shown.version}
              onFile={(path) => onSelect({ version, file: path })}
            />
          </div>
          <div className="flex h-full min-w-0 flex-col overflow-hidden rounded-xl bg-card shadow-card">
            <SkillFacts
              name={name}
              meta={manifestMeta(latest.data ?? shown)}
              workspaceSlug={workspace?.slug ?? null}
              canUse={workspace?.status === "active"}
            />
            <VersionHistory
              versions={versions.data}
              loading={versions.isPending}
              selected={shown.version}
              latest={latest.data?.version}
              onVersion={(next) =>
                onSelect({ version: next === latest.data?.version ? undefined : next })
              }
            />
          </div>
        </div>
      )}
      <UsedIn
        skill={name}
        items={usage.data}
        loading={usage.isPending}
        error={usage.isError ? usage.error : null}
        onRetry={() => void usage.refetch()}
      />
    </>
  );
}

function descriptionOf(detail: SkillVersionDetail): string | null {
  const manifest = detail.files.find((entry) => entry.path === "skill.json");
  if (manifest === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(manifest.content);
    if (parsed !== null && typeof parsed === "object" && "description" in parsed) {
      const value = (parsed as { description: unknown }).description;
      return typeof value === "string" ? value : null;
    }
  } catch {
    // An unreadable manifest has no description to show.
  }
  return null;
}

function FileViewer({
  detail,
  file,
  isLatest,
  onFile,
}: {
  detail: SkillVersionDetail;
  file: string | undefined;
  isLatest: boolean;
  onFile: (path: string) => void;
}) {
  const files = useMemo(() => sortSkillFiles(detail.files), [detail.files]);
  const current: SkillFile | undefined = files.find((entry) => entry.path === file) ?? files[0];

  return (
    <section aria-labelledby="skill-files-title" className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-divider border-b px-(--card-pad) py-3.5">
        <h2 id="skill-files-title" className="text-heading text-foreground">
          Files
        </h2>
        <span className="text-muted-foreground text-sm">
          v{detail.version}
          {isLatest ? ", latest" : ""} · {detail.fileCount}{" "}
          {detail.fileCount === 1 ? "file" : "files"} · {formatBytes(detail.bytes)}
        </span>
      </div>
      <ScrollArea orientation="horizontal" className="border-divider border-b">
        <div role="tablist" aria-label="Files" className="flex w-max gap-1 px-4 py-2">
          {files.map((entry) => (
            <button
              key={entry.path}
              type="button"
              role="tab"
              aria-selected={entry.path === current?.path}
              onClick={() => onFile(entry.path)}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 font-mono text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                entry.path === current?.path
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <FileTextIcon aria-hidden="true" className="size-3.5" />
              {entry.path}
            </button>
          ))}
        </div>
      </ScrollArea>
      {current ? (
        <div role="tabpanel" aria-label={current.path} className="min-w-0 p-(--card-pad)">
          {isMarkdownPath(current.path) ? (
            <Markdown text={current.content} className="leading-relaxed" />
          ) : (
            <pre className="whitespace-pre-wrap break-words font-mono text-xs text-text-2">
              {current.content}
            </pre>
          )}
        </div>
      ) : null}
    </section>
  );
}

function VersionHistory({
  versions,
  loading,
  selected,
  latest,
  onVersion,
}: {
  versions: SkillVersionSummary[] | undefined;
  loading: boolean;
  selected: number;
  latest: number | undefined;
  onVersion: (version: number) => void;
}) {
  const me = useMe();
  return (
    <section aria-labelledby="skill-versions-title" className="flex min-w-0 flex-1 flex-col">
      <div className="flex items-baseline gap-2.5 px-(--card-pad) pt-(--card-pad) pb-3">
        <h2 id="skill-versions-title" className="text-heading text-foreground">
          Versions
        </h2>
        {versions ? (
          <span className="text-muted-foreground text-sm tabular-nums">{versions.length}</span>
        ) : null}
      </div>
      {loading ? (
        <Skeleton className="mx-(--card-pad) mb-(--card-pad) h-32" />
      ) : (
        <ol>
          {(versions ?? []).map((entry) => (
            <li key={entry.version} className="border-divider border-t">
              <button
                type="button"
                aria-current={entry.version === selected ? "true" : undefined}
                onClick={() => onVersion(entry.version)}
                className={cn(
                  "flex w-full flex-col gap-0.5 px-(--card-pad) py-3 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50",
                  entry.version === selected && "bg-muted",
                )}
              >
                <span className="flex items-baseline gap-2">
                  <span className="font-medium text-base text-foreground tabular-nums">
                    v{entry.version}
                  </span>
                  {entry.version === latest ? (
                    <span className="text-muted-foreground text-xs">Latest</span>
                  ) : null}
                  <RelativeTime
                    value={entry.publishedAt}
                    className="ml-auto text-small text-muted-foreground"
                  />
                </span>
                <span className="text-sm text-text-2">
                  {entry.changelog ?? <span className="text-muted-foreground">No changelog</span>}
                </span>
                <span className="text-small text-muted-foreground">
                  {publisherLabel(entry.publishedByUser, me.id)} · {entry.fileCount}{" "}
                  {entry.fileCount === 1 ? "file" : "files"}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function UsedIn({
  skill,
  items,
  loading,
  error,
  onRetry,
}: {
  /** The skill's name, so a video opened from here leads back to it. */
  skill: string;
  items: SkillUsageItem[] | undefined;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
}) {
  return (
    <SectionCard title="Used in" note={items ? itemCount(items.length) : undefined} flush>
      <div>
        {loading ? (
          <Skeleton className="mx-(--card-pad) mb-(--card-pad) h-24" />
        ) : error ? (
          <ErrorState
            size="compact"
            title="Couldn't load where the skill was used"
            error={error}
            onRetry={onRetry}
          />
        ) : (items ?? []).length === 0 ? (
          <EmptyState
            size="compact"
            icon={PuzzleIcon}
            title="Not used yet"
            description="Items show up here once a producer reports a step made with this skill."
          />
        ) : (
          <ul>
            {(items ?? []).map((item) => (
              <li
                key={item.itemId}
                className="relative flex min-h-14 items-center gap-3 border-divider border-t px-(--card-pad) py-2.5 transition-colors hover:bg-muted/50 has-[a:focus-visible]:bg-muted/50"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <ItemLink
                    itemId={item.itemId}
                    from={{ key: "skill", id: skill }}
                    workspace={item.workspaceSlug}
                    className="truncate font-medium text-foreground outline-none after:absolute after:inset-0 after:content-['']"
                  >
                    {item.title}
                  </ItemLink>
                  <span className="truncate text-small text-muted-foreground">
                    {item.workspaceName} · used in{" "}
                    {item.steps.map((key) => PROGRESS_STEP_LABELS[key]).join(", ")}
                  </span>
                </div>
                <span className="flex shrink-0 items-center gap-1.5 text-sm text-text-2">
                  {item.health === "failed" ? (
                    <TriangleAlertIcon aria-hidden="true" className="size-3.5 text-status-red" />
                  ) : item.health === "active" ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="size-3.5 text-status-blue motion-safe:animate-spin"
                    />
                  ) : null}
                  {PROGRESS_STEP_LABELS[item.stage]}
                  {item.health === "failed" ? <span className="sr-only">, failed</span> : null}
                </span>
                <RelativeTime
                  value={item.lastUsedAt}
                  className="hidden w-14 shrink-0 text-right text-muted-foreground text-sm sm:block"
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}
