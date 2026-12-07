import { IdSchema, type Workspace } from "@loomcast/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { PageHeader } from "@/components/PageHeader";
import { ConversationPanel } from "@/features/conversation/ConversationPanel";
import { projectConversationQueryOptions } from "@/features/conversation/ProjectChat";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";
import { errorMessage } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

/** `project`: a studio project whose conversation to open (Open in Chat); it then leaves. */
const ChatSearchSchema = z.object({ project: IdSchema.optional().catch(undefined) });

export const Route = createFileRoute("/_app/w/$workspace/chat")({
  validateSearch: ChatSearchSchema,
  staticData: { breadcrumb: "Chat" },
  component: ChatPage,
});

/**
 * Opens the project in the address's own conversation (`studio.projects.conversation`, started on
 * first use), the same one its page's Chat shows, then takes `project` out of the address.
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
        const conversation = await queryClient.fetchQuery(
          projectConversationQueryOptions(projectId),
        );
        // An existing conversation keeps its messages: only the list learns of it.
        await queryClient.invalidateQueries({
          queryKey: queryKeys.conversations.list(workspace.id),
        });
        void navigate({
          search: (previous) => ({
            ...previous,
            project: undefined,
            conversation: conversation.id,
          }),
          replace: true,
        });
      } catch (error) {
        toast.error("Couldn't open the project's conversation", {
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
