import { createFileRoute } from "@tanstack/react-router";
import { LibraryView } from "@/features/library/LibraryView";
import { LibrarySearchSchema } from "@/features/library/search";
import { VideosHeader } from "@/features/library/VideosHeader";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/library")({
  validateSearch: LibrarySearchSchema,
  staticData: { breadcrumb: "Videos" },
  component: LibraryPage,
});

/** Videos' All videos tab: the library. */
function LibraryPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <WorkspacePage title="Videos">
      {(workspace) => (
        <VideosHeader workspace={workspace} tab="library">
          <LibraryView
            key={workspace.id}
            workspaceId={workspace.id}
            search={search}
            onSearchChange={(next) => void navigate({ search: next, replace: true })}
          />
        </VideosHeader>
      )}
    </WorkspacePage>
  );
}
