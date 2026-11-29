import { SectionCard } from "@loomcast/ui/components/section-card";
import { CodeBlock } from "./CopyButton";

export const MCP_PATH = "/mcp";
export const TOKEN_PLACEHOLDER = "<your-access-token>";

/**
 * A generic config for MCP clients that connect over streamable HTTP. The
 * token is always a placeholder: real secrets never appear outside the
 * one-time reveal.
 */
export function mcpClientConfig(origin: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        loomcast: {
          type: "http",
          url: `${origin}${MCP_PATH}`,
          headers: { Authorization: `Bearer ${TOKEN_PLACEHOLDER}` },
        },
      },
    },
    null,
    2,
  );
}

export function McpConfigSnippet() {
  const config = mcpClientConfig(window.location.origin);

  return (
    <SectionCard title="Connect an MCP client" contentClassName="flex flex-col gap-3">
      <p className="text-pretty text-sm text-text-2">
        Clients that speak MCP over streamable HTTP need the server URL and a token sent as a bearer
        header. Key names differ a little between clients; most accept this shape. Replace{" "}
        <code className="font-mono text-foreground text-mono">{TOKEN_PLACEHOLDER}</code> with a
        token from the list above.
      </p>
      <CodeBlock
        value={config}
        copyLabel="Copy MCP configuration"
        overflow="scroll"
        codeClassName="leading-normal"
      />
    </SectionCard>
  );
}
