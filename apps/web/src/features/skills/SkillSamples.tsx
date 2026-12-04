import {
  PROGRESS_STEP_LABELS,
  type SkillDeclaredSampleItem,
  SkillManifestSchema,
  type SkillMeta,
  type SkillSampleItem,
  type SkillVersionDetail,
  skillMetaFromManifest,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { StatusPill } from "@loomcast/ui/components/StatusPill";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, ExternalLinkIcon, FileTextIcon, SparklesIcon } from "lucide-react";
import { useId } from "react";
import { ErrorState } from "@/components/ErrorState";
import { ItemLink } from "@/features/content-item/ItemLink";
import { Markdown } from "@/features/conversation/Markdown";
import { mediaFit } from "@/features/library/LibraryGrid";
import { FORMAT_ICONS, formatLabel } from "@/features/post-formats/FormatBadge";
import { Poster } from "@/features/review-queue/Poster";
import { SKILL_OUTPUT_LABELS, toolLabel } from "./catalogue";
import { toolAnchor } from "./links";
import { skillSamplesQueryOptions } from "./queries";
import { skillUseHref } from "./SkillsCatalogue";

const viewsFormat = new Intl.NumberFormat("en", { notation: "compact" });

/** What a version's `skill.json` declares, or the empty meta when it has none or it does not read. */
export function manifestMeta(detail: Pick<SkillVersionDetail, "files">): SkillMeta {
  const file = detail.files.find((entry) => entry.path === "skill.json");
  if (file === undefined) return skillMetaFromManifest(null);
  try {
    const parsed = SkillManifestSchema.safeParse(JSON.parse(file.content));
    return skillMetaFromManifest(parsed.success ? parsed.data : null);
  } catch {
    return skillMetaFromManifest(null);
  }
}

/** A heading for a section inside one of the skill page's two cards. */
function SectionHeading({ id, title, note }: { id: string; title: string; note?: string }) {
  return (
    <div className="flex items-baseline gap-2.5 px-(--card-pad) pt-(--card-pad) pb-3">
      <h2 id={id} className="text-heading text-foreground">
        {title}
      </h2>
      {note ? <span className="text-muted-foreground text-sm">{note}</span> : null}
    </div>
  );
}

/**
 * What a skill declares: what it produces, its inputs, stages and tools (each tool links to its
 * row in Tools), and Use, which starts a project with it.
 */
export function SkillFacts({
  name,
  meta,
  workspaceSlug,
  canUse,
}: {
  name: string;
  meta: SkillMeta;
  workspaceSlug: string | null;
  canUse: boolean;
}) {
  const navigate = useNavigate();
  const headingId = useId();
  const usable =
    meta.produces === null ||
    (meta.produces.type !== "router" && meta.produces.type !== "automation");
  return (
    <section aria-labelledby={headingId} className="border-divider border-b pb-(--card-pad)">
      <SectionHeading id={headingId} title="What it makes" />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 px-(--card-pad) text-sm">
        <dt className="text-muted-foreground">Produces</dt>
        <dd className="text-foreground">
          {meta.produces
            ? `${SKILL_OUTPUT_LABELS[meta.produces.type]} · ${meta.produces.label}`
            : "Not declared"}
        </dd>
        <dt className="text-muted-foreground">Inputs</dt>
        <dd className="text-text-2">{meta.inputs.length > 0 ? meta.inputs.join("; ") : "n/a"}</dd>
        <dt className="text-muted-foreground">Stages</dt>
        <dd className="text-text-2">
          {meta.stages.length > 0
            ? meta.stages.map((stage) => PROGRESS_STEP_LABELS[stage]).join(" → ")
            : "n/a"}
        </dd>
        <dt className="text-muted-foreground">Tools</dt>
        <dd className="flex flex-wrap gap-x-2 gap-y-1 text-text-2">
          {meta.tools.length === 0
            ? "n/a"
            : meta.tools.map((tool) =>
                workspaceSlug ? (
                  <Link
                    key={tool}
                    to="/w/$workspace/studio/tools"
                    params={{ workspace: workspaceSlug }}
                    hash={toolAnchor(tool)}
                    className="rounded-sm font-mono text-xs underline decoration-border underline-offset-2 outline-none hover:text-foreground hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {toolLabel(tool)}
                  </Link>
                ) : (
                  <Link
                    key={tool}
                    to="/tools"
                    hash={toolAnchor(tool)}
                    className="rounded-sm font-mono text-xs underline decoration-border underline-offset-2 outline-none hover:text-foreground hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {toolLabel(tool)}
                  </Link>
                ),
              )}
        </dd>
      </dl>
      {canUse && workspaceSlug !== null && usable ? (
        <div className="px-(--card-pad) pt-4">
          <Button
            className="w-full sm:w-auto"
            onClick={() => void navigate({ href: skillUseHref(workspaceSlug, name) })}
          >
            <SparklesIcon aria-hidden="true" />
            Use in a new project
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/**
 * The skill's samples: the Library items it produced, as the Library's cards, then the samples
 * its manifest declares (a text file shown in place, or a link).
 */
export function SkillSamplesSection({
  name,
  workspaceId,
}: {
  name: string;
  workspaceId: string | null;
}) {
  const headingId = useId();
  const query = useQuery(skillSamplesQueryOptions(name, workspaceId));
  const produced = query.data?.produced ?? [];
  const declared = query.data?.declared ?? [];
  const count = produced.length + declared.length;

  return (
    <section aria-labelledby={headingId} className="border-divider border-b pb-(--card-pad)">
      <SectionHeading
        id={headingId}
        title="Samples"
        note={query.isSuccess && count > 0 ? String(count) : undefined}
      />
      <div className="flex flex-col gap-4 px-(--card-pad)">
        {query.isPending ? (
          <Skeleton className="h-40 w-full rounded-lg" />
        ) : query.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load the samples"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : count === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-4 text-muted-foreground text-sm">
            No samples yet. Items made with this skill appear here once their production is
            reported.
          </p>
        ) : (
          <>
            {produced.length > 0 ? (
              <ul
                aria-label="Produced"
                className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3"
              >
                {produced.map((sample) => (
                  <ProducedCard key={sample.itemId} skill={name} sample={sample} />
                ))}
              </ul>
            ) : null}
            {declared.length > 0 ? (
              <ul aria-label="Declared" className="flex flex-col gap-2">
                {declared.map((sample) => (
                  <DeclaredSample
                    key={`${sample.title}-${sample.path ?? sample.url}`}
                    sample={sample}
                  />
                ))}
              </ul>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

/** A produced item as the Library draws it: the 4:5 box with its type, then its title and state. */
function ProducedCard({ skill, sample }: { skill: string; sample: SkillSampleItem }) {
  const Icon = FORMAT_ICONS[sample.format];
  return (
    <li
      data-sample={sample.itemId}
      className="relative flex min-w-0 flex-col rounded-lg border bg-card has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring"
    >
      <div className="relative aspect-[4/5] w-full overflow-hidden rounded-t-lg border-b">
        <Poster
          preview={sample.preview}
          format={sample.format}
          fit={mediaFit(sample.format)}
          className="aspect-auto size-full rounded-none bg-media ring-0"
          iconClassName="size-6 text-white/50"
        />
        <span className="absolute top-2 left-2 inline-flex h-5 items-center gap-1 rounded-full bg-background/85 px-1.5 font-medium text-foreground text-xs">
          <Icon aria-hidden="true" className="size-3 text-muted-foreground" />
          {formatLabel(sample.format)}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-2.5">
        <ItemLink
          itemId={sample.itemId}
          from={{ key: "skill", id: skill }}
          workspace={sample.workspaceSlug}
          className="line-clamp-2 min-h-[2lh] font-medium text-foreground text-sm leading-snug outline-none after:absolute after:inset-0 after:content-['']"
        >
          {sample.title}
        </ItemLink>
        <div className="mt-auto flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
          <StatusPill kind="pipeline" status={sample.itemState} />
          {sample.views !== null ? (
            <span className="ml-auto tabular-nums">{viewsFormat.format(sample.views)} views</span>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** A declared sample: a link that opens elsewhere, or a text file that unfolds in place. */
function DeclaredSample({ sample }: { sample: SkillDeclaredSampleItem }) {
  if (sample.url !== null) {
    return (
      <li className="flex min-h-11 items-center gap-2 rounded-md bg-muted px-3 text-sm">
        <ExternalLinkIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <a
          href={sample.url}
          target="_blank"
          rel="noreferrer noopener"
          className="min-w-0 truncate text-foreground underline decoration-border underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {sample.title}
        </a>
      </li>
    );
  }
  return (
    <li className="rounded-md bg-muted text-sm">
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronRightIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
          <FileTextIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate text-foreground">{sample.title}</span>
          {sample.path ? (
            <span className="ml-auto hidden shrink-0 font-mono text-muted-foreground text-xs sm:inline">
              {sample.path}
            </span>
          ) : null}
        </summary>
        <div className="border-divider border-t px-3 py-3">
          {sample.text ? (
            // Sample text is written by people and agents outside the app: the markdown viewer
            // never turns it into HTML.
            <Markdown text={sample.text} className="text-sm leading-relaxed" />
          ) : (
            <p className="text-muted-foreground">The file is empty.</p>
          )}
        </div>
      </details>
    </li>
  );
}
