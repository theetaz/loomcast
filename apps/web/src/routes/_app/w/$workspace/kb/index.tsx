import { KbTagSchema } from "@loomcast/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { KnowledgePage } from "@/features/kb/KnowledgePage";
import { KB_FILTERS } from "@/features/kb/kinds";
import { WorkspacePage } from "@/features/workspace/WorkspaceLayout";
import { pageParam, sizeParam } from "@/lib/page-search";

const kbSearchSchema = z.object({
  kind: z.enum(KB_FILTERS).optional().catch(undefined),
  tag: KbTagSchema.optional().catch(undefined),
  q: z.string().max(200).optional().catch(undefined),
  /** The list's page and rows per page; a search shows its best matches instead. */
  page: pageParam,
  size: sizeParam,
});

export const Route = createFileRoute("/_app/w/$workspace/kb/")({
  validateSearch: kbSearchSchema,
  component: KnowledgeTab,
});

function KnowledgeTab() {
  const { workspace: workspaceParam } = Route.useParams();
  const { kind = "all", tag, q = "", page, size } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <WorkspacePage title="Knowledge">
      {(workspace) => (
        <KnowledgePage
          workspace={workspace}
          workspaceParam={workspaceParam}
          state={{ kind, tag: tag ?? null, q }}
          paging={{ page, size }}
          // A new kind, tag or search starts again on the first page; the size is kept.
          onStateChange={(next) =>
            void navigate({
              search: {
                ...(size ? { size } : {}),
                ...(next.kind === "all" ? {} : { kind: next.kind }),
                ...(next.tag ? { tag: next.tag } : {}),
                ...(next.q ? { q: next.q } : {}),
              },
              replace: true,
            })
          }
        />
      )}
    </WorkspacePage>
  );
}
