import type {
  ProgressStepKey,
  StudioArtifact,
  StudioProjectDetail,
  StudioRun,
  Workspace,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { DropdownMenuItem } from "@loomcast/ui/components/dropdown-menu";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArchiveIcon,
  FolderXIcon,
  LightbulbIcon,
  LinkIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  SparklesIcon,
} from "lucide-react";
import { type CSSProperties, type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageState } from "@/components/layout/PageColumn";
import { type SectionTab, SectionTabs } from "@/components/SectionTabs";
import { ProjectChat } from "@/features/conversation/ProjectChat";
import {
  devicesQueryOptions,
  summarizeStudio,
  useDevicesCapacityLive,
} from "@/features/devices/queries";
import { errorMessage, isApiError } from "@/lib/api";
import { useTitle } from "@/lib/use-title";
import { Discussion } from "./Discussion";
import { NotesCard } from "./NotesCard";
import { OutputsCard, RunChips } from "./OutputsCard";
import { LinkItemDialog, OutputsTab } from "./OutputsTab";
import { PipelineTab } from "./PipelineTab";
import { ProjectHeader } from "./ProjectHeader";
import { projectQueryOptions, useArchiveProject, useNewIdeaFromProject } from "./queries";
import { ResearchCard } from "./ResearchCard";
import { ProjectRunRow } from "./RunRow";
import { isAnalysis, newSkillDraftHref } from "./review";
import { ScriptCard } from "./ScriptCard";
import { SourcesCard } from "./SourcesCard";
import { StageMap } from "./StageMap";
import { ReviewBanner, StageView } from "./StageView";
import type { ProjectSearch, ProjectTab } from "./search";
import {
  focusRun,
  ProjectSelectionContext,
  useProjectSelectionState,
  useProjectShortcuts,
} from "./selection";
import { defaultStage, stageRuns } from "./stage-map";
import { useStudioLive } from "./use-studio-live";

/** Where Chat and Discussion share a column beside the tabs (Tailwind's `lg`). */
export const WIDE_QUERY = "(min-width: 1024px)";

/** Whether a media query matches, kept current as the window resizes. */
function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => true,
  );
}

/** Whether the window is at least `lg` wide, kept current as it resizes. */
export function useWide(): boolean {
  return useMediaQuery(WIDE_QUERY);
}

/** What the side column shows: the project's chat first, or the discussion. */
type SideColumn = "chat" | "discussion";

/** The Chat | Discussion switch in the side column's header. */
function ColumnSwitch({
  value,
  onChange,
}: {
  value: SideColumn;
  onChange: (value: SideColumn) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      size="sm"
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next as SideColumn);
      }}
      aria-label="Show in the column"
    >
      {/* Each item as wide as its label: equal halves would crowd "Discussion". */}
      <ToggleGroupItem value="chat" className="flex-none">
        Chat
      </ToggleGroupItem>
      <ToggleGroupItem value="discussion" className="flex-none">
        Discussion
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

export interface ProjectPageProps {
  workspace: Workspace;
  /** Null when the address holds no valid id: the page says the project is not found. */
  projectId: string | null;
  search: ProjectSearch;
  onSearchChange: (next: ProjectSearch) => void;
}

/** A project's page: loading, not found and error states, then the project. */
export function ProjectPage({ workspace, projectId, search, onSearchChange }: ProjectPageProps) {
  useStudioLive();
  useDevicesCapacityLive();
  const query = useQuery({ ...projectQueryOptions(projectId ?? ""), enabled: projectId !== null });
  useTitle(query.data ? `${query.data.project.title} · ${workspace.name}` : workspace.name);

  if (projectId === null || isApiError(query.error, 404)) {
    return <ProjectNotFound workspace={workspace} />;
  }
  if (query.isError && !query.data) {
    return (
      <PageState>
        <ErrorState
          title="Couldn't load this project"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </PageState>
    );
  }
  if (!query.data) return <ProjectPageSkeleton />;

  return (
    <ProjectView
      workspace={workspace}
      detail={query.data}
      search={search}
      onSearchChange={onSearchChange}
    />
  );
}

/** The id of the stage view, which the stage map's selected node controls. */
const STAGE_VIEW_ID = "project-stage-view";

function ProjectView({
  workspace,
  detail,
  search,
  onSearchChange,
}: {
  workspace: Workspace;
  detail: StudioProjectDetail;
  search: ProjectSearch;
  onSearchChange: (next: ProjectSearch) => void;
}) {
  const { project } = detail;
  const archived = project.status === "archived";
  const readOnly = archived || workspace.status !== "active";
  const wide = useWide();
  const tab: ProjectTab = search.tab ?? "workspace";
  const [side, setSide] = useState<SideColumn>(tab === "discussion" ? "discussion" : "chat");
  // From `lg` up Chat and Discussion are the side column, not tabs.
  const shown: ProjectTab = wide && (tab === "discussion" || tab === "chat") ? "workspace" : tab;
  // The stage open under the map: the address's, else the first awaiting review, else current.
  const [fallbackStage] = useState(() => defaultStage(detail, search.artifact));
  const stage: ProgressStepKey = search.stage ?? fallbackStage;
  const selectStage = (key: ProgressStepKey) =>
    onSearchChange({
      ...search,
      stage: key,
      // A stage opens on Workspace; Chat stays where it is.
      tab: shown === "workspace" || (!wide && tab === "chat") ? search.tab : undefined,
    });
  const tabs: SectionTab[] = [
    { value: "workspace", label: "Workspace" },
    { value: "pipeline", label: "Pipeline" },
    { value: "outputs", label: "Outputs", count: project.itemIds.length },
    ...(wide
      ? []
      : [
          { value: "chat", label: "Chat" },
          { value: "discussion", label: "Discussion", count: project.counts.openComments },
        ]),
  ];
  /** "Ask in chat": the side column's Chat from `lg` up, the Chat tab under it. */
  const openChat = () => {
    if (wide) setSide("chat");
    else onSearchChange({ ...search, tab: "chat" });
  };
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const navigate = useNavigate();
  const newIdea = useNewIdeaFromProject(project);
  // The analysis a new skill learns from by default: the newest that succeeded.
  const newestAnalysis = detail.runs.find(
    (run) => (isAnalysis(run) || run.kind === "review") && run.status === "succeeded",
  );
  const [linking, setLinking] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const focusComposer = () => {
    if (wide) setSide("discussion");
    else if (tab !== "discussion") onSearchChange({ ...search, tab: "discussion" });
    setFocusRequest((count) => count + 1);
  };
  const devices = useQuery(devicesQueryOptions());
  // Until the devices load, a queued run reads as waiting rather than as having no agent.
  const agentOnline = devices.data ? summarizeStudio(devices.data).state === "online" : true;
  const selection = useProjectSelectionState(detail, search.artifact);
  const addNoteRef = useRef<(() => void) | null>(null);
  useProjectShortcuts({
    j: () => focusRun(1),
    k: () => focusRun(-1),
    "[": () => selection.stepArtifact(-1),
    "]": () => selection.stepArtifact(1),
    n: () => addNoteRef.current?.(),
    c: focusComposer,
  });

  const renderRun = (run: StudioRun, chips: boolean) => (
    <ProjectRunRow
      key={run.id}
      run={run}
      agentOnline={agentOnline}
      readOnly={readOnly}
      selected={selection.run?.id === run.id}
      onSelect={() => selection.selectRun(run.id)}
    >
      {chips && run.status === "succeeded" ? (
        <RunChips artifacts={detail.artifacts.filter((artifact) => artifact.runId === run.id)} />
      ) : null}
    </ProjectRunRow>
  );
  const commentOnArtifact = (artifact: StudioArtifact) => {
    selection.setTarget({ type: "artifact", id: artifact.id });
    focusComposer();
  };
  // Research lists every run in its Sources card (with or without a source); other stages here.
  const ownRuns = stage === "research" ? [] : stageRuns(detail.runs, stage);
  const scriptCard = (
    <ScriptCard
      detail={detail}
      readOnly={readOnly}
      onAskInChat={openChat}
      menuItems={
        readOnly
          ? undefined
          : (_version, text) => (
              <DropdownMenuItem
                disabled={text === null || newIdea.isPending}
                onSelect={() =>
                  newIdea.mutate(text ?? undefined, {
                    onSuccess: () =>
                      toast.success("New idea added to the Library and linked", {
                        description: "The script is its pitch.",
                      }),
                    onError: (error) => toast.error(errorMessage(error)),
                  })
                }
              >
                <LightbulbIcon aria-hidden="true" />
                New idea from this script
              </DropdownMenuItem>
            )
      }
    />
  );
  const extra =
    stage === "research" ? (
      <>
        <SourcesCard
          detail={detail}
          readOnly={readOnly}
          renderRun={(run) => renderRun(run, true)}
        />
        <OutputsCard
          sources={detail.sources}
          runs={detail.runs}
          readOnly={readOnly}
          actions={
            readOnly
              ? undefined
              : (artifact) => (
                  <Button size="xs" variant="ghost" onClick={() => commentOnArtifact(artifact)}>
                    <MessageSquareIcon aria-hidden="true" />
                    Comment
                  </Button>
                )
          }
        />
      </>
    ) : stage === "script" ? (
      scriptCard
    ) : null;

  const chat = (className: string, headerAction?: ReactNode) => (
    <ProjectChat
      project={project}
      stage={stage}
      onSelectStage={selectStage}
      className={className}
      {...(headerAction ? { headerAction } : {})}
    />
  );
  const discussion = (headerAction?: ReactNode) => (
    <Discussion
      detail={detail}
      readOnly={readOnly}
      composerRef={composerRef}
      focusRequest={focusRequest}
      visible={wide ? side === "discussion" : shown === "discussion"}
      {...(headerAction ? { headerAction } : {})}
    />
  );
  const switcher = <ColumnSwitch value={side} onChange={setSide} />;

  return (
    <ProjectSelectionContext.Provider value={selection}>
      <div className="flex flex-col gap-(--grid-gap)">
        <ProjectHeader
          project={project}
          readOnly={readOnly}
          canRestore={workspace.status === "active"}
          actions={
            <Button asChild variant="outline">
              <Link
                to="/w/$workspace/chat"
                params={{ workspace: workspace.slug }}
                search={{ project: project.id }}
              >
                <MessagesSquareIcon aria-hidden="true" />
                Open in Chat
              </Link>
            </Button>
          }
          menuItems={
            <>
              <DropdownMenuItem disabled={readOnly} onSelect={() => setLinking(true)}>
                <LinkIcon aria-hidden="true" />
                Link a Library item
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={readOnly}
                onSelect={() =>
                  void navigate({
                    href: newSkillDraftHref(workspace.slug, project.id, newestAnalysis?.id),
                  })
                }
              >
                <SparklesIcon aria-hidden="true" />
                Create a skill from this analysis
              </DropdownMenuItem>
            </>
          }
        />
        {archived ? (
          <ArchivedBanner projectId={project.id} canRestore={workspace.status === "active"} />
        ) : null}
        <ReviewBanner detail={detail} selected={stage} onSelect={selectStage} />
        <StageMap
          pipeline={project.pipeline}
          current={project.stage}
          selected={stage}
          onSelect={selectStage}
          reviews={detail.reviews}
          plan={project.plan}
          controls={shown === "workspace" ? STAGE_VIEW_ID : undefined}
        />
        <ProjectColumns
          side={
            wide ? (side === "chat" ? chat("h-full", switcher) : discussion(switcher)) : undefined
          }
        >
          <SectionTabs
            label="Project sections"
            tabs={tabs}
            value={shown}
            className="flex-1"
            onValueChange={(value) =>
              onSearchChange({
                ...search,
                tab: value === "workspace" ? undefined : (value as ProjectTab),
              })
            }
          >
            {shown === "pipeline" ? (
              <PipelineTab detail={detail} readOnly={readOnly} />
            ) : shown === "chat" ? (
              chat("h-[min(48rem,calc(100svh-14rem))]")
            ) : shown === "discussion" ? (
              discussion()
            ) : shown === "outputs" ? (
              <>
                <OutputsTab detail={detail} readOnly={readOnly} onLink={() => setLinking(true)} />
                <ResearchCard projectId={project.id} />
              </>
            ) : (
              <>
                <StageView
                  key={stage}
                  id={STAGE_VIEW_ID}
                  detail={detail}
                  stage={stage}
                  readOnly={readOnly}
                  onSelect={selectStage}
                  onCommentOnStage={() => {
                    selection.setTarget({ type: "stage", id: stage });
                    focusComposer();
                  }}
                  {...(readOnly ? {} : { onCommentOnArtifact: commentOnArtifact })}
                  initialArtifactId={search.artifact}
                  extra={extra}
                  runs={
                    ownRuns.length > 0 ? (
                      <SectionCard
                        title="Runs"
                        note={`${ownRuns.length} filed here`}
                        data-slot="stage-runs"
                        contentClassName="flex flex-col gap-1"
                      >
                        {ownRuns.map((run) => renderRun(run, false))}
                      </SectionCard>
                    ) : null
                  }
                />
                <NotesCard detail={detail} readOnly={readOnly} addNoteRef={addNoteRef} />
              </>
            )}
          </SectionTabs>
        </ProjectColumns>
        <LinkItemDialog detail={detail} open={linking} onOpenChange={setLinking} />
      </div>
    </ProjectSelectionContext.Provider>
  );
}

/**
 * The sticky side column's height: the viewport under the top bar, at least 26rem. The tabs'
 * column is at least as tall, and its last card grows to fill, so the two columns always end
 * level: when the tabs are short they stretch to the chat, and when they are long the chat
 * sticks beside them and comes to rest at their end.
 */
const COLUMNS_STYLE: CSSProperties & Record<"--stage-h", string> = {
  "--stage-h": "max(26rem, calc(100svh - var(--topbar-h) - 2 * var(--grid-gap)))",
};

/**
 * The tabs and, from `lg` up, the side column beside them (the project's chat or discussion),
 * sticky under the top bar at the viewport's height.
 */
export function ProjectColumns({ children, side }: { children: ReactNode; side?: ReactNode }) {
  return (
    <div
      data-slot="project-grid"
      style={COLUMNS_STYLE}
      className={cn(
        "grid items-stretch gap-(--grid-gap)",
        side !== undefined &&
          "lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem] 2xl:grid-cols-[minmax(0,1fr)_26rem]",
      )}
    >
      <div
        data-slot="project-main"
        className={cn(
          "flex min-w-0 flex-col",
          side !== undefined &&
            "min-h-(--stage-h) [&_[data-slot=tabs-content]>*:last-child]:flex-1",
        )}
      >
        {children}
      </div>
      {side !== undefined ? (
        <aside
          data-slot="project-side"
          aria-label="Project chat and discussion"
          className="min-w-0"
        >
          <div className="sticky top-[calc(var(--topbar-h)+var(--grid-gap))] flex h-(--stage-h) flex-col">
            {side}
          </div>
        </aside>
      ) : null}
    </div>
  );
}

function ArchivedBanner({ projectId, canRestore }: { projectId: string; canRestore: boolean }) {
  const archive = useArchiveProject(projectId);
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-card px-(--card-pad) py-3 text-body shadow-card"
    >
      <ArchiveIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      <span className="flex-1">This project is archived. It can be read but not changed.</span>
      {canRestore ? (
        <Button
          variant="outline"
          size="sm"
          disabled={archive.isPending}
          onClick={() =>
            archive.mutate("restore", { onError: (error) => toast.error(errorMessage(error)) })
          }
        >
          <ButtonLabel labels={["Restore", "Restoring…"]}>
            {archive.isPending ? "Restoring…" : "Restore"}
          </ButtonLabel>
        </Button>
      ) : null}
    </div>
  );
}

function ProjectNotFound({ workspace }: { workspace: Workspace }) {
  return (
    <PageState>
      <h1 className="sr-only">Project not found</h1>
      <EmptyState
        icon={FolderXIcon}
        title="Project not found"
        description="It may have been removed, or the link points somewhere else."
        action={
          <Button asChild variant="outline">
            <Link to="/w/$workspace/studio/projects" params={{ workspace: workspace.slug }}>
              All projects
            </Link>
          </Button>
        }
      />
    </PageState>
  );
}

/** The page's placeholder: the header, the stage map, the cards and the chat column. */
export function ProjectPageSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-(--grid-gap)">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-80 max-w-full" />
        <Skeleton className="h-4 w-56" />
      </div>
      <Skeleton className="h-18 w-full rounded-xl" />
      <div className="grid gap-(--grid-gap) lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem] 2xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="flex flex-col gap-(--grid-gap)">
          <Skeleton className="h-8 w-72" />
          <Skeleton className="h-36 rounded-xl" />
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
        <Skeleton className="hidden h-full min-h-96 rounded-xl lg:block" />
      </div>
    </div>
  );
}
