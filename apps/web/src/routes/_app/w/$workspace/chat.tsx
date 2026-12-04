import { IdSchema, type Workspace } from "@loomcast/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { PageHeader } from "@/components/PageHeader";
import { ConversationPanel } from "@/features/conversation/ConversationPanel";
import { addConversation } from "@/features/conversation/queries";
import { projectQueryOptions } from "@/features/studio-projects/queries";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";
import { api, errorMessage } from "@/lib/api";

/** `project`: a studio project to start a conversation about (Open in Chat); it then leaves. */
const ChatSearchSchema = z.object({ project: IdSchema.optional().catch(undefined) });

export const Route = createFileRoute("/_app/w/$workspace/chat")({
  validateSearch: ChatSearchSchema,
  staticData: { breadcrumb: "Chat" },
  component: ChatPage,
});

/** The title of a conversation started from a project, which names it. */
function projectConversationTitle(title: string): string {
  return `Project: ${title}`.slice(0, 200);
}

/**
 * Opens a new conversation about the project in the address, titled with its name, then takes
 * `project` out of the address and opens the conversation.
 */
function useProjectConversation(workspace: Workspace, projectId: string | undefined) {
  const queryClient = useQueryClient();
  const navigate = Route.useNavigate();
  const started = useRef<string | null>(null);
  useEffect(() => {
    if (!projectId || started.current === projectId) return;
    started.current = projectId;
    void (async () => {
      try {
        const detail = await queryClient.fetchQuery(projectQueryOptions(projectId));
        const conversation = await api.request("conversations.create", {
          params: { workspaceId: workspace.id },
          body: { title: projectConversationTitle(detail.project.title) },
        });
        addConversation(queryClient, conversation);
        void navigate({
          search: (previous) => ({
            ...previous,
            project: undefined,
            conversation: conversation.id,
          }),
          replace: true,
        });
      } catch (error) {
        toast.error("Couldn't start a conversation about the project", {
          description: errorMessage(error),
        });
        void navigate({
          search: (previous) => ({ ...previous, project: undefined }),
          replace: true,
        });
      }
    })();
  }, [projectId, workspace.id, queryClient, navigate]);
}

function ChatPage() {
  const { project } = Route.useSearch();
  return (
    <WorkspacePage title="Chat">
      {(workspace) => <ChatBody workspace={workspace} projectId={project} />}
    </WorkspacePage>
  );
}

function ChatBody({ workspace, projectId }: { workspace: Workspace; projectId?: string }) {
  useProjectConversation(workspace, projectId);
  return (
    <>
      <PageHeader
        title="Chat"
        description="Brainstorm with the studio agent: find ideas, research a topic, draft a script or plan a video."
      />
      <ConversationPanel workspace={workspace} />
    </>
  );
}
