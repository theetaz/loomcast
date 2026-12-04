import { createFileRoute } from "@tanstack/react-router";
import { LibraryHeader } from "@/features/library/LibraryHeader";
import { LibraryView } from "@/features/library/LibraryView";
import { LibrarySearchSchema } from "@/features/library/search";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";

export const Route = createFileRoute("/_app/w/$workspace/library")({
  validateSearch: LibrarySearchSchema,
  staticData: { breadcrumb: "Library" },
  component: LibraryPage,
});

/** The Library: everything the workspace posts, of every type, from idea to published. */
function LibraryPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <WorkspacePage title="Library">
      {(workspace) => (
        <>
          <LibraryHeader workspace={workspace} />
          <LibraryView
            key={workspace.id}
            workspaceId={workspace.id}
            search={search}
            onSearchChange={(next) => void navigate({ search: next, replace: true })}
          />
        </>
      )}
    </WorkspacePage>
  );
}
