import type { StudioProjectDetail, Workspace } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { DropdownMenuItem } from "@loomcast/ui/components/dropdown-menu";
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
import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";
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
import { BriefCard } from "./BriefCard";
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
import { hasScriptCard, ScriptCard } from "./ScriptCard";
import { SourcesCard } from "./SourcesCard";
import { StageReviews } from "./StageReviewCard";
import { StageStrip } from "./StageStrip";
import type { ProjectSearch, ProjectTab } from "./search";
import {
  focusRun,
  ProjectSelectionContext,
  useProjectSelectionState,
  useProjectShortcuts,
} from "./selection";
import { useStudioLive } from "./use-studio-live";

/** Where the Discussion column appears beside the cards (Tailwind's `lg`). */
export const WIDE_QUERY = "(min-width: 1024px)";
/** Where the Discussion column can switch to the project's Chat (Tailwind's `xl`). */
export const CHAT_COLUMN_QUERY = "(min-width: 1280px)";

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

/** What the column beside the cards shows at `xl`. */
type SideColumn = "discussion" | "chat";

/** The Discussion | Chat switch in the column's header at `xl`. */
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
      <ToggleGroupItem value="discussion">Discussion</ToggleGroupItem>
      <ToggleGroupItem value="chat">Chat</ToggleGroupItem>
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
  const chatColumn = useMediaQuery(CHAT_COLUMN_QUERY);
  const tab: ProjectTab = search.tab ?? "workspace";
  // At `lg` Discussion is a column, not a tab; at `xl` that column switches to Chat.
  const [side, setSide] = useState<SideColumn>(tab === "chat" ? "chat" : "discussion");
  const column: SideColumn = chatColumn ? side : "discussion";
  const shown: ProjectTab =
    (wide && tab === "discussion") || (chatColumn && tab === "chat") ? "workspace" : tab;
  const tabs: SectionTab[] = [
    { value: "workspace", label: "Workspace" },
    { value: "pipeline", label: "Pipeline" },
    { value: "outputs", label: "Outputs", count: project.itemIds.length },
    ...(wide
      ? []
      : [{ value: "discussion", label: "Discussion", count: project.counts.openComments }]),
    ...(chatColumn ? [] : [{ value: "chat", label: "Chat" }]),
  ];
  /** "Ask in chat": the Chat column at `xl`, the Chat tab under it. */
  const openChat = () => {
    if (chatColumn) {
      setSide("chat");
      if (tab !== "workspace") onSearchChange({ ...search, tab: undefined });
    } else {
      onSearchChange({ ...search, tab: "chat" });
    }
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
    if (!wide && tab !== "discussion") onSearchChange({ ...search, tab: "discussion" });
    if (chatColumn) setSide("discussion");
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
        <StageStrip
          pipeline={project.pipeline}
          current={project.stage}
          runs={detail.runs}
          readOnly={readOnly}
          projectId={project.id}
          reviews={detail.reviews}
        />
        <SectionTabs
          label="Project sections"
          tabs={tabs}
          value={shown}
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
            <ProjectChat project={project} className="h-[min(48rem,calc(100svh-14rem))]" />
          ) : shown === "outputs" ? (
            <>
              <OutputsTab detail={detail} readOnly={readOnly} onLink={() => setLinking(true)} />
              <ResearchCard projectId={project.id} />
            </>
          ) : (
            <WorkspaceGrid
              main={
                <>
                  <StageReviews detail={detail} readOnly={readOnly} />
                  <BriefCard project={project} readOnly={readOnly} />
                  <SourcesCard
                    detail={detail}
                    readOnly={readOnly}
                    renderRun={(run) => (
                      <ProjectRunRow
                        key={run.id}
                        run={run}
                        agentOnline={agentOnline}
                        readOnly={readOnly}
                        selected={selection.run?.id === run.id}
                        onSelect={() => selection.selectRun(run.id)}
                      >
                        {run.status === "succeeded" ? (
                          <RunChips
                            artifacts={detail.artifacts.filter(
                              (artifact) => artifact.runId === run.id,
                            )}
                          />
                        ) : null}
                      </ProjectRunRow>
                    )}
                  />
                  <OutputsCard
                    sources={detail.sources}
                    runs={detail.runs}
                    readOnly={readOnly}
                    actions={
                      readOnly
                        ? undefined
                        : (artifact) => (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                selection.selectArtifact(artifact);
                                focusComposer();
                              }}
                            >
                              <MessageSquareIcon aria-hidden="true" />
                              Comment
                            </Button>
                          )
                    }
                  />
                  {hasScriptCard(detail) ? (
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
                  ) : null}
                  <NotesCard detail={detail} readOnly={readOnly} addNoteRef={addNoteRef} />
                </>
              }
              discussion={
                column === "chat" ? (
                  <ProjectChat
                    project={project}
                    className="h-full"
                    headerAction={<ColumnSwitch value={column} onChange={setSide} />}
                  />
                ) : (
                  <Discussion
                    detail={detail}
                    readOnly={readOnly}
                    composerRef={composerRef}
                    focusRequest={focusRequest}
                    visible={wide || shown === "discussion"}
                    {...(chatColumn
                      ? { headerAction: <ColumnSwitch value={column} onChange={setSide} /> }
                      : {})}
                  />
                )
              }
              showDiscussion={shown === "discussion"}
            />
          )}
        </SectionTabs>
        <LinkItemDialog detail={detail} open={linking} onOpenChange={setLinking} />
      </div>
    </ProjectSelectionContext.Provider>
  );
}

/**
 * The Workspace tab: a stack of cards and, when there is one, the Discussion column beside it at
 * `lg` and up. The grid stretches both columns to the taller one and the last card of the stack
 * grows to fill, so the two columns always end level. Under `lg` Discussion is its own tab:
 * `showDiscussion` shows it in place of the stack.
 */
export function WorkspaceGrid({
  main,
  discussion,
  showDiscussion = false,
}: {
  main: ReactNode;
  discussion?: ReactNode;
  showDiscussion?: boolean;
}) {
  return (
    <div
      data-slot="project-grid"
      className={cn(
        "grid items-stretch gap-(--grid-gap)",
        discussion !== undefined &&
          "lg:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_24rem]",
      )}
    >
      <div
        data-slot="project-main"
        className={cn(
          "flex min-w-0 flex-col gap-(--grid-gap) *:last:flex-1",
          showDiscussion && "max-lg:hidden",
        )}
      >
        {main}
      </div>
      {discussion !== undefined ? (
        <div
          data-slot="project-discussion"
          className={cn("flex min-w-0 flex-col", !showDiscussion && "max-lg:hidden")}
        >
          {discussion}
        </div>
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

/** The page's placeholder: the header, the stage strip and the cards, at their loaded sizes. */
export function ProjectPageSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-(--grid-gap)">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-80 max-w-full" />
        <Skeleton className="h-4 w-56" />
      </div>
      <Skeleton className="h-10 w-full rounded-lg" />
      <Skeleton className="h-8 w-72" />
      <div className="grid gap-(--grid-gap) lg:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex flex-col gap-(--grid-gap)">
          <Skeleton className="h-36 rounded-xl" />
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
        <Skeleton className="hidden h-full min-h-96 rounded-xl lg:block" />
      </div>
    </div>
  );
}
