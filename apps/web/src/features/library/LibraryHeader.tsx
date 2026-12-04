import type { Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { ImagePlusIcon, PlusIcon } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { NewPostDialog } from "@/features/composer/NewPostDialog";
import { NewIdeaDialog } from "./NewIdeaDialog";

/** What the Library holds, under its title. */
export const LIBRARY_DESCRIPTION =
  "Everything this workspace posts: videos, carousels, photos, stories and text.";

/** The header of the Library: the h1, what it holds, and New post and New idea in an active workspace. */
export function LibraryHeader({ workspace }: { workspace: Pick<Workspace, "id" | "status"> }) {
  return (
    <PageHeader
      title="Library"
      description={LIBRARY_DESCRIPTION}
      actions={
        workspace.status === "active" ? (
          <>
            <NewPostDialog workspaceId={workspace.id}>
              <Button variant="outline">
                <ImagePlusIcon aria-hidden="true" />
                New post
              </Button>
            </NewPostDialog>
            <NewIdeaDialog workspaceId={workspace.id}>
              <Button>
                <PlusIcon aria-hidden="true" />
                New idea
              </Button>
            </NewIdeaDialog>
          </>
        ) : null
      }
    />
  );
}
