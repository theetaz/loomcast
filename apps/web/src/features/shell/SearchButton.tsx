import { Button } from "@loomcast/ui/components/button";
import { Kbd } from "@loomcast/ui/components/kbd";
import { cn } from "@loomcast/ui/lib/cn";
import { SearchIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { preloadPalette, usePaletteModule, whenIdle } from "@/features/palette/load";
import { IS_MAC, usePaletteShortcut } from "@/features/palette/use-palette-shortcut";
import { NewWorkspaceDialog } from "@/features/workspaces/NewWorkspaceDialog";

/** Starts loading the palette chunk; a failure is retried on the next attempt. */
function warmPalette() {
  void preloadPalette().catch(() => {});
}

/**
 * Opens the command palette, as do ⌘K (Ctrl K elsewhere) anywhere in the app.
 * The shortcut toggles it. Nothing animates on the key or the click.
 *
 * The open state and the shortcut live here, in the main chunk; the palette
 * itself is a separate chunk, loaded on idle or when the pointer or focus
 * reaches this button. Asked to open before the chunk is there, the palette
 * appears as soon as it arrives, without a spinner.
 *
 * Render exactly one: the full field in the sidebar on wide screens, the icon
 * in the top bar on phones, where the sidebar is a sheet.
 */
export function SearchButton({ compact = false }: { compact?: boolean }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const palette = usePaletteModule();

  useEffect(() => whenIdle(warmPalette), []);

  const request = (open: boolean) => {
    setPaletteOpen(open);
    if (!open) return;
    preloadPalette().catch(() => {
      setPaletteOpen(false);
      toast.error("Couldn't open search", {
        id: "palette-load-failed",
        description: "Check your connection, then try again.",
      });
    });
  };

  usePaletteShortcut(() => request(!paletteOpen));

  return (
    <>
      <Button
        variant={compact ? "ghost" : "outline"}
        size={compact ? "icon-sm" : "default"}
        onClick={() => request(true)}
        onPointerEnter={warmPalette}
        onFocus={warmPalette}
        aria-keyshortcuts={IS_MAC ? "Meta+K" : "Control+K"}
        aria-haspopup="dialog"
        aria-label={compact ? "Search or jump to…" : undefined}
        className={cn(
          !compact &&
            "w-full justify-start gap-2 pr-1.5 pl-2.5 font-normal text-muted-foreground dark:bg-transparent",
        )}
      >
        <SearchIcon aria-hidden="true" />
        {compact ? null : (
          <>
            <span>Search or jump to…</span>
            <Kbd aria-hidden="true" className="ml-auto">
              {IS_MAC ? "⌘K" : "Ctrl K"}
            </Kbd>
          </>
        )}
      </Button>
      {palette ? (
        <palette.CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          onNewWorkspace={() => setNewWorkspaceOpen(true)}
        />
      ) : null}
      <NewWorkspaceDialog open={newWorkspaceOpen} onOpenChange={setNewWorkspaceOpen} />
    </>
  );
}
