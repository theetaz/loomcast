import {
  CONTENT_SEARCH_MAX_LENGTH,
  type ContentItem,
  type StudioProjectDetail,
} from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@loomcast/ui/components/dialog";
import { Input } from "@loomcast/ui/components/input";
import { StatusPill } from "@loomcast/ui/components/StatusPill";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { useQuery } from "@tanstack/react-query";
import { LibraryBigIcon, LinkIcon, PlusIcon, UnlinkIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { RelativeTime } from "@/components/RelativeTime";
import { ItemLink } from "@/features/content-item/ItemLink";
import { useDebouncedValue } from "@/features/kb/use-debounced-value";
import { formatLabel } from "@/features/post-formats/FormatBadge";
import { Poster } from "@/features/review-queue/Poster";
import { api, errorMessage } from "@/lib/api";
import { useLinkItem, useNewIdeaFromProject } from "./queries";
import { canSendToLibrary, SendToLibraryDialog } from "./SendToLibraryDialog";

/**
 * The Library items the project ends in, the first being the primary one: link one from the
 * workspace's Library, start a new idea from the project, or unlink. Items open with the project
 * in their trail.
 */
export function OutputsTab({
  detail,
  readOnly,
  onLink,
}: {
  detail: StudioProjectDetail;
  readOnly: boolean;
  /** Opens the Library picker. */
  onLink: () => void;
}) {
  const { project } = detail;
  const link = useLinkItem(project.id);
  const newIdea = useNewIdeaFromProject(project);
  const [sending, setSending] = useState(false);
  // Videos and images the project made or holds, newest first: each can become a draft item.
  const media = detail.artifacts
    .filter(canSendToLibrary)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const items = project.itemIds
    .map((id) => detail.items.find((item) => item.id === id))
    .filter((item): item is ContentItem => item !== undefined);

  const actions = readOnly ? null : (
    <>
      {media.length > 0 ? (
        <Button size="sm" variant="outline" onClick={() => setSending(true)}>
          <LibraryBigIcon aria-hidden="true" />
          Send to Library…
        </Button>
      ) : null}
      <Button size="sm" variant="outline" onClick={onLink}>
        <LinkIcon aria-hidden="true" />
        Link a Library item
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={newIdea.isPending}
        onClick={() =>
          newIdea.mutate(undefined, {
            onSuccess: () => toast.success("New idea added to the Library and linked"),
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      >
        <PlusIcon aria-hidden="true" />
        <ButtonLabel labels={["New idea from this project", "Adding…"]}>
          {newIdea.isPending ? "Adding…" : "New idea from this project"}
        </ButtonLabel>
      </Button>
    </>
  );

  return (
    <SectionCard title="Outputs" note="Library items this project makes" flush action={actions}>
      <SendToLibraryDialog
        projectId={project.id}
        artifacts={media}
        open={sending}
        onOpenChange={setSending}
      />
      {items.length === 0 ? (
        <EmptyState
          size="compact"
          icon={LibraryBigIcon}
          title="No Library items yet"
          description="Link the item this project makes, start a new idea from it, or send a video or image to the Library."
        />
      ) : (
        <ul aria-label="Linked Library items" className="flex flex-col">
          {items.map((item, index) => (
            <li
              key={item.id}
              className="flex items-center gap-3 border-divider border-b px-(--card-pad) py-2.5 last:border-b-0"
            >
              <Poster preview={item.preview} format={item.format} className="w-9" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <ItemLink
                  itemId={item.id}
                  from={{ key: "project", id: project.id }}
                  className="truncate font-medium text-body hover:underline"
                >
                  {item.title}
                </ItemLink>
                <span className="flex flex-wrap items-center gap-1.5 text-small text-muted-foreground">
                  {index === 0 ? <span className="text-foreground">Primary</span> : null}
                  {index === 0 ? <span aria-hidden="true">·</span> : null}
                  <span>{formatLabel(item.format)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    updated <RelativeTime value={item.updatedAt} format="relative" />
                  </span>
                </span>
              </div>
              <StatusPill kind="pipeline" status={item.state} />
              {readOnly ? null : (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Unlink ${item.title}`}
                  disabled={link.isPending}
                  onClick={() =>
                    link.mutate(
                      { itemId: item.id, link: false },
                      { onError: (error) => toast.error(errorMessage(error)) },
                    )
                  }
                >
                  <UnlinkIcon aria-hidden="true" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/** Picks a Library item of the workspace to link as one of the project's outputs. */
export function LinkItemDialog({
  detail,
  open,
  onOpenChange,
}: {
  detail: StudioProjectDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { project } = detail;
  const link = useLinkItem(project.id);
  const [input, setInput] = useState("");
  const q = useDebouncedValue(input.trim(), 250);
  const query = useQuery({
    queryKey: ["studio", "link-items", project.workspaceId, q],
    queryFn: ({ signal }) =>
      api.request("content.list", {
        query: { workspaceId: project.workspaceId, limit: 20, ...(q ? { q } : {}) },
        signal,
      }),
    enabled: open,
  });
  const items = (query.data?.items ?? []).filter((item) => !project.itemIds.includes(item.id));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setInput("");
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-120">
        <DialogHeader>
          <DialogTitle>Link a Library item</DialogTitle>
          <DialogDescription>
            The item becomes an output of this project. An item belongs to one project.
          </DialogDescription>
        </DialogHeader>
        <Input
          type="search"
          aria-label="Search the Library"
          placeholder="Search the Library"
          value={input}
          maxLength={CONTENT_SEARCH_MAX_LENGTH}
          onChange={(event) => setInput(event.target.value)}
        />
        <ScrollArea viewportClassName="max-h-80" className="min-h-40">
          {query.isPending ? (
            <p className="px-1 py-2 text-muted-foreground text-sm">Loading the Library…</p>
          ) : items.length === 0 ? (
            <p className="px-1 py-2 text-muted-foreground text-sm">No item matches.</p>
          ) : (
            <ul aria-label="Library items" className="flex flex-col">
              {items.map((item) => (
                <li key={item.id} className="flex items-center gap-3 py-1.5">
                  <Poster preview={item.preview} format={item.format} className="w-7" />
                  <span className="min-w-0 flex-1 truncate text-body">{item.title}</span>
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={`Link ${item.title}`}
                    disabled={link.isPending}
                    onClick={() =>
                      link.mutate(
                        { itemId: item.id, link: true },
                        {
                          onSuccess: () => onOpenChange(false),
                          onError: (error) => toast.error(errorMessage(error)),
                        },
                      )
                    }
                  >
                    Link
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
