import { INTEL_DEPTHS, type IntelDepth, type ResearchPost } from "@loomcast/contracts";
import { Button, ButtonLabel } from "@loomcast/ui/components/button";
import { Checkbox } from "@loomcast/ui/components/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { cn } from "@loomcast/ui/lib/cn";
import { ScanSearchIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api";
import { EXTRACT_MAX, extractable, outcomeSummary, queuedNothing, selectAll } from "./extract";
import { canExtract, postTitle } from "./format";
import { PostsList } from "./PostsList";
import { useExtractPosts } from "./queries";
import type { PostsSearch } from "./search";

export const DEPTH_LABELS: Record<IntelDepth, string> = {
  full: "Full breakdown",
  quick: "Quick (measures only)",
};

/**
 * The Posts tab: the list with a checkbox per post that can be extracted, a bar to extract up to
 * 20 at once, and Extract on each row that has no breakdown yet.
 */
export function PostsPage({
  workspaceId,
  workspaceParam,
  search,
  onSearchChange,
  readOnly = false,
}: {
  workspaceId: string;
  workspaceParam: string;
  search: PostsSearch;
  onSearchChange: (next: PostsSearch) => void;
  /** An archived workspace lists its posts but extracts nothing. */
  readOnly?: boolean;
}) {
  const extract = useExtractPosts();
  const [posts, setPosts] = useState<readonly ResearchPost[]>([]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [depth, setDepth] = useState<IntelDepth>("full");
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());

  const onPostsChange = useCallback((shown: readonly ResearchPost[]) => {
    setPosts(shown);
    // A post that left the list, or can no longer be extracted, leaves the selection.
    setPicked((current) => {
      const next = new Set(extractable(shown, current));
      return next.size === current.size ? current : next;
    });
  }, []);

  const eligible = posts.filter(canExtract);
  const selected = extractable(posts, picked);
  const full = selected.length >= EXTRACT_MAX;
  const allPicked = eligible.length > 0 && (full || eligible.every((post) => picked.has(post.id)));

  const run = (videoIds: string[], force = false) => {
    setPendingIds(new Set(videoIds));
    extract.mutate(
      { videoIds, depth, ...(force ? { force } : {}) },
      {
        onSuccess: ({ results }) => {
          const summary = outcomeSummary(results);
          if (queuedNothing(results)) toast.info(summary);
          else toast.success(summary);
          setPicked((current) => {
            const next = new Set(current);
            for (const id of videoIds) next.delete(id);
            return next;
          });
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't ask for the extraction.")),
        onSettled: () => setPendingIds(new Set()),
      },
    );
  };

  const toggle = (post: ResearchPost, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(post.id);
      else next.delete(post.id);
      return next;
    });

  const checkbox = (post: ResearchPost) => {
    const extractableNow = canExtract(post);
    const checked = picked.has(post.id);
    return (
      <Checkbox
        aria-label={`Select ${postTitle(post)}`}
        checked={checked}
        disabled={!extractableNow || (full && !checked)}
        onCheckedChange={(value) => toggle(post, value === true)}
        className="bg-card"
      />
    );
  };

  const selection = readOnly
    ? undefined
    : {
        header: (
          <Checkbox
            aria-label="Select every post that can be extracted"
            checked={allPicked ? true : selected.length > 0 ? "indeterminate" : false}
            disabled={eligible.length === 0}
            onCheckedChange={(value) =>
              setPicked(value === true ? new Set(selectAll(posts, picked)) : new Set())
            }
          />
        ),
        cell: checkbox,
      };

  const rowAction = readOnly
    ? undefined
    : (post: ResearchPost) =>
        canExtract(post) && post.extractStatus !== "done" ? (
          <Button
            size="xs"
            variant="outline"
            aria-label={`Extract ${postTitle(post)}`}
            disabled={extract.isPending && pendingIds.has(post.id)}
            onClick={() => run([post.id])}
          >
            <ScanSearchIcon aria-hidden="true" />
            Extract
          </Button>
        ) : null;

  // Always there (with Extract disabled until posts are picked), so the list never moves.
  const toolbar = readOnly ? null : (
    <div
      role="toolbar"
      aria-label="Selected posts"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-card px-(--card-pad) py-2.5 shadow-card",
      )}
    >
      <p aria-live="polite" className="text-sm tabular-nums">
        {selected.length === 0 ? (
          <span className="text-muted-foreground">
            Pick posts to extract up to {EXTRACT_MAX} at once.
          </span>
        ) : (
          <>
            {selected.length} selected
            {full ? (
              <span className="text-muted-foreground"> · at most {EXTRACT_MAX} at a time</span>
            ) : null}
          </>
        )}
      </p>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Select value={depth} onValueChange={(value) => setDepth(value as IntelDepth)}>
          <SelectTrigger aria-label="Depth" size="sm" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {INTEL_DEPTHS.map((value) => (
              <SelectItem key={value} value={value}>
                {DEPTH_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          variant="ghost"
          disabled={selected.length === 0}
          onClick={() => setPicked(new Set())}
        >
          Clear
        </Button>
        <Button
          size="sm"
          disabled={selected.length === 0 || extract.isPending}
          onClick={() => run(selected)}
        >
          <ScanSearchIcon aria-hidden="true" />
          <ButtonLabel labels={[`Extract ${EXTRACT_MAX}`, "Asking…"]}>
            {extract.isPending
              ? "Asking…"
              : selected.length === 0
                ? "Extract"
                : `Extract ${selected.length}`}
          </ButtonLabel>
        </Button>
      </div>
    </div>
  );

  return (
    <PostsList
      workspaceId={workspaceId}
      workspaceParam={workspaceParam}
      search={search}
      onSearchChange={onSearchChange}
      selection={selection}
      renderAction={rowAction}
      onPostsChange={onPostsChange}
      toolbar={toolbar}
      readOnly={readOnly}
    />
  );
}
