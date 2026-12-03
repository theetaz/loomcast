import type { Workspace } from "@loomcast/contracts";
import { PageHeader } from "@/components/PageHeader";
import type { PageSearch } from "@/lib/page-search";
import { DecisionLog } from "./DecisionLog";
import { KbList, type KbListState } from "./KbList";
import type { KbFilter } from "./kinds";
import { NewEntryButton, NewEntryMenu } from "./NewEntryMenu";

function emptyAction(workspaceParam: string, kind: KbFilter) {
  switch (kind) {
    case "all":
    case "brainstorm":
      return (
        <NewEntryButton workspaceParam={workspaceParam} kind="brainstorm" label="New brainstorm" />
      );
    case "note":
      return <NewEntryButton workspaceParam={workspaceParam} kind="note" label="New note" />;
    case "decision":
      return (
        <NewEntryButton workspaceParam={workspaceParam} kind="decision" label="Record decision" />
      );
    case "reference":
      return (
        <NewEntryButton workspaceParam={workspaceParam} kind="reference" label="Add reference" />
      );
    default:
      return null;
  }
}

export interface KnowledgePageProps {
  workspace: Workspace;
  workspaceParam: string;
  state: KbListState;
  onStateChange: (next: KbListState) => void;
  /** The page and rows per page in the address. */
  paging: PageSearch;
}

/** The Knowledge page: what the workspace knows, and the ways to add to it. */
export function KnowledgePage({
  workspace,
  workspaceParam,
  state,
  onStateChange,
  paging,
}: KnowledgePageProps) {
  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <PageHeader
        title="Knowledge"
        description="Ideas, references, decisions and notes. The studio agent reads them when it writes."
        actions={<NewEntryMenu workspaceParam={workspaceParam} />}
      />
      <KbList
        workspace={workspace}
        workspaceParam={workspaceParam}
        state={state}
        onStateChange={onStateChange}
        paging={paging}
        emptyAction={(kind) => emptyAction(workspaceParam, kind)}
        renderKind={{
          decision: () => (
            <DecisionLog workspace={workspace} workspaceParam={workspaceParam} paging={paging} />
          ),
        }}
      />
    </div>
  );
}
