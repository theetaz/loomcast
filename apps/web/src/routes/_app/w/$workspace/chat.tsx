import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { ConversationPanel } from "@/features/conversation/ConversationPanel";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/chat")({
  staticData: { breadcrumb: "Chat" },
  component: ChatPage,
});

function ChatPage() {
  return (
    <WorkspacePage title="Chat">
      {(workspace) => (
        <>
          <PageHeader
            title="Chat"
            description="Brainstorm with the studio agent: find ideas, research a topic, draft a script or plan a video."
          />
          <ConversationPanel workspace={workspace} />
        </>
      )}
    </WorkspacePage>
  );
}
