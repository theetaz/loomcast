import { catalogTools } from "@loomcast/contracts";
import type { SkillCatalogService } from "../../skills/catalog";
import type { ToolCatalogService } from "../../tools/service";
import type { WorkspacesService } from "../../workspaces/service";
import { defineTool, McpToolError, type ToolDefinition } from "./registry";

export interface CatalogToolsDeps {
  tools: ToolCatalogService;
  skillCatalog: SkillCatalogService;
  workspaces: Pick<WorkspacesService, "get">;
}

/** Most entries named one by one in a summary. */
const SUMMARY_LIMIT = 25;

function more(total: number): string[] {
  return total > SUMMARY_LIMIT ? [`- and ${total - SUMMARY_LIMIT} more`] : [];
}

/**
 * `tool.list`, `tool.publish_catalog` and `skill.list`: the tools catalogue Content Machine
 * publishes (`cm tools sync --yes`) and the Skills catalogue. Catalogues are global; `skill.list`
 * names a workspace only to add its usage.
 */
export function createCatalogTools(deps: CatalogToolsDeps): ToolDefinition[] {
  const { tools, skillCatalog, workspaces } = deps;

  const list = defineTool(catalogTools["tool.list"], {
    async handler(input) {
      const [state, { catalog }] = await Promise.all([tools.state(), tools.catalog()]);
      const q = input.q?.toLowerCase();
      const entries = (catalog?.tools ?? []).filter(
        (tool) =>
          (input.group === undefined || tool.group === input.group) &&
          (q === undefined ||
            [tool.id, tool.usage, tool.summary].some((text) => text.toLowerCase().includes(q))),
      );
      return {
        ...state,
        tools: entries.map(({ id, usage, group, status, summary, runnable, argsSchema }) => ({
          id,
          usage,
          group,
          status,
          summary,
          runnable,
          argsSchema,
        })),
      };
    },
    summary: ({ version, checksum, tools: entries }) => {
      if (version === null) {
        return "No tools catalogue is published yet. Run cm tools sync --yes on the studio Mac.";
      }
      const lines = entries
        .slice(0, SUMMARY_LIMIT)
        .map(
          (tool) =>
            `- ${tool.id}: ${tool.usage}${tool.status === "planned" ? " (planned)" : ""}` +
            `${tool.runnable ? " [runnable]" : ""}`,
        );
      return [
        `Content Machine ${version} (checksum ${checksum}): ${entries.length} tool${
          entries.length === 1 ? "" : "s"
        }.`,
        ...lines,
        ...more(entries.length),
      ].join("\n");
    },
  });

  const publish = defineTool(catalogTools["tool.publish_catalog"], {
    async handler(input, { caller }) {
      return tools.publish(input.catalog, input.checksum, {
        kind: "token",
        id: caller.token.id,
        userId: caller.token.user.id,
        ip: caller.ip,
      });
    },
    summary: ({ version, checksum, changed }) =>
      changed
        ? `Published the tools catalogue ${version} (checksum ${checksum}).`
        : `The tools catalogue ${version} is already published (checksum ${checksum}); nothing changed.`,
    auditData: ({ version, checksum, changed }) => ({ version, checksum, changed }),
  });

  const skills = defineTool(catalogTools["skill.list"], {
    resolveWorkspace: async (input) =>
      input.workspaceId === undefined
        ? undefined
        : ((await workspaces.get(input.workspaceId))?.id ?? null),
    async handler(input, { workspaceId }) {
      if (input.workspaceId !== undefined && workspaceId === null) {
        throw new McpToolError("not_found", "No workspace has that id or slug.");
      }
      const items = await skillCatalog.list(workspaceId ?? undefined);
      return {
        items:
          input.produces === undefined
            ? items
            : items.filter((skill) => skill.produces?.type === input.produces),
      };
    },
    summary: ({ items }) => {
      if (items.length === 0) {
        return "No published skill matches.";
      }
      const lines = items.slice(0, SUMMARY_LIMIT).map((skill) => {
        const produces = skill.produces === null ? "not declared" : skill.produces.type;
        const used = skill.usage === null ? "" : `, ${skill.usage.items} items here`;
        return `- ${skill.name} v${skill.latestVersion} (${produces}, ${skill.scope}${used})`;
      });
      return [
        `${items.length} skill${items.length === 1 ? "" : "s"}:`,
        ...lines,
        ...more(items.length),
      ].join("\n");
    },
  });

  return [list, publish, skills];
}
