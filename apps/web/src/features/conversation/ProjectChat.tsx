import {
  PROGRESS_STEP_LABELS,
  type ProgressStepKey,
  type StudioProject,
} from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { lazy, type ReactNode, type Ref, Suspense, useId, useState } from "react";
import { ErrorState } from "@/components/ErrorState";
import { useWorkspace } from "@/features/workspace/queries";
import { api } from "@/lib/api";
import { ChatModelMenu, useChatModel } from "./ChatModelMenu";
import { MessagesSkeleton } from "./MessagesSkeleton";
import { PlanPanel } from "./PlanPanel";
import { createConversationStore } from "./store";
import { useConversationLive } from "./use-conversation-live";

// The thread brings the markdown renderer; it loads with the chat, not with the page.
const ConversationThread = lazy(() =>
  import("./ConversationThread").then((module) => ({ default: module.ConversationThread })),
);

const noop = () => {};

/** A studio project's conversation; the API creates it on first use. */
export function projectConversationQueryOptions(projectId: string) {
  return queryOptions({
    queryKey: ["studio", "project-conversation", projectId] as const,
    queryFn: () => api.request("studio.projects.conversation", { params: { id: projectId } }),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * The project's own conversation with the studio agent (spec 3e), in the same thread, streaming
 * and composer as the workspace chat. Its session knows the project and can save script versions
 * and start skill runs, which show on the page as they happen. Each message carries the stage the
 * owner has open, so one chat serves every step. The thread scrolls inside; the caller sets the
 * height (the side column's sticky height, or a fixed height in the Chat tab).
 */
export function ProjectChat({
  project,
  className,
  headerAction,
  composerRef,
  stage,
  onSelectStage,
}: {
  project: StudioProject;
  className?: string;
  /** Beside the title, such as the Discussion | Chat switch. */
  headerAction?: ReactNode;
  composerRef?: Ref<HTMLTextAreaElement>;
  /** The stage the owner is looking at: named in the header and sent with each message. */
  stage?: ProgressStepKey | undefined;
  /** Opens a stage of the project, for the plan's stage links. */
  onSelectStage?: ((stage: ProgressStepKey) => void) | undefined;
}) {
  const headingId = useId();
  const [model, setModel] = useChatModel(project.id);
  const conversation = useQuery(projectConversationQueryOptions(project.id));
  const workspace = useWorkspace(project.workspaceId);
  const [store] = useState(createConversationStore);
  const [ownRef] = useState(() => ({ current: null as HTMLTextAreaElement | null }));
  useConversationLive(project.workspaceId, store, conversation.data?.id);

  const failed = conversation.isError ? conversation : workspace.isError ? workspace : null;

  return (
    <section
      aria-labelledby={headingId}
      data-slot="project-chat"
      className={cn(
        "flex min-h-110 min-w-0 flex-col overflow-hidden rounded-xl bg-card shadow-card",
        className,
      )}
    >
      <div className="flex min-h-(--control-h-sm) shrink-0 items-center gap-2.5 border-divider border-b px-(--card-pad) pt-(--card-pad) pb-2">
        <h2 id={headingId} className="text-heading text-foreground">
          Chat
        </h2>
        <span data-slot="chat-about" className="min-w-0 truncate text-muted-foreground text-sm">
          {stage ? `About ${PROGRESS_STEP_LABELS[stage]}` : "About this project"}
        </span>
        {headerAction ? <div className="ml-auto shrink-0">{headerAction}</div> : null}
      </div>
      {project.plan ? (
        <PlanPanel
          projectId={project.id}
          plan={project.plan}
          onSelectStage={onSelectStage}
          readOnly={project.status === "archived"}
        />
      ) : null}
      {failed ? (
        <ErrorState
          size="compact"
          className="flex-1"
          title="Couldn't open the chat"
          error={failed.error}
          onRetry={() => void failed.refetch()}
          retrying={failed.isFetching}
        />
      ) : conversation.data && workspace.data ? (
        <Suspense fallback={<MessagesSkeleton />}>
          <ConversationThread
            workspace={workspace.data}
            conversation={conversation.data}
            store={store}
            onConversationCreated={noop}
            composerRef={composerRef ?? ownRef}
            stage={stage}
            model={model}
            composerTools={<ChatModelMenu value={model} onChange={setModel} />}
            emptyDescription="Ask about any step of this project. Each message tells the studio agent which stage you have open."
          />
        </Suspense>
      ) : (
        <MessagesSkeleton />
      )}
    </section>
  );
}
