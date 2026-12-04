import { ToolCatalogResponseSchema, ToolCatalogSchema } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { MOCK_TOOL_CATALOG, mockToolCatalogResponse } from "@/mocks/tools";

describe("tool catalogue mock fixtures", () => {
  it("follow the contracts", () => {
    expect(ToolCatalogSchema.parse(MOCK_TOOL_CATALOG)).toEqual(MOCK_TOOL_CATALOG);
    ToolCatalogResponseSchema.parse(mockToolCatalogResponse());
    expect(mockToolCatalogResponse(null)).toEqual({ catalog: null });
  });

  it("mark only the registry's tools runnable, with their arguments", () => {
    const tools = mockToolCatalogResponse().catalog?.tools ?? [];
    expect(tools.filter((tool) => tool.runnable).map((tool) => tool.id)).toEqual([
      "cm.download",
      "cm.decode",
      "cm.analyze",
    ]);
    const analyze = tools.find((tool) => tool.id === "cm.analyze");
    expect(Object.keys((analyze?.argsSchema?.properties ?? {}) as object)).toContain("noOcr");
    expect(tools.find((tool) => tool.id === "cm.say")?.argsSchema).toBeNull();
    expect(tools.some((tool) => tool.status === "planned")).toBe(true);
  });

  it("add usage only for a named workspace, keeping each usage line", () => {
    const withUsage = mockToolCatalogResponse().catalog?.tools ?? [];
    expect(withUsage.find((tool) => tool.id === "cm.say")?.used?.items).toBe(18);
    expect(withUsage.find((tool) => tool.id === "cm.doctor")?.used).toEqual({
      items: 0,
      lastUsedAt: null,
    });
    expect(withUsage.find((tool) => tool.id === "cm.say")?.usage).toBe(
      "cm say [text] | --file | --lines",
    );
    const without = mockToolCatalogResponse(undefined, { usage: null }).catalog?.tools ?? [];
    expect(without.every((tool) => tool.used === null)).toBe(true);
  });
});
