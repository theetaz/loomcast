import { SkillManifestSchema } from "@loomcast/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  formToManifestJson,
  manifestToForm,
  parseManifestObject,
} from "@/features/skill-drafts/manifest";
import { mockSkillDraftFiles } from "@/mocks/skill-drafts";
import { renderApp } from "./support/render";
import { draftIds, draftPath, skillDraftsSetup } from "./support/skill-drafts";

const manifestText = (name = "unfolded-x-style") =>
  mockSkillDraftFiles(name, "both").find((file) => file.path === "skill.json")?.content ?? "";

describe("skill.json form logic", () => {
  it("round-trips a manifest through the form without changing it", () => {
    const raw = parseManifestObject(manifestText());
    if (!raw) throw new Error("no manifest");
    const form = manifestToForm(raw);
    expect(form).toMatchObject({
      name: "unfolded-x-style",
      kind: "skill",
      producesType: "reel",
      producesLabel: "Build Ladder reel",
      stages: ["script", "visuals"],
      tools: ["cm.say"],
      origin: "ours",
      samples: [{ title: "Hole to tunnel beat sheet", path: "samples/hole-breakdown.md", url: "" }],
    });
    const text = formToManifestJson(form, raw);
    expect(JSON.parse(text)).toEqual(raw);
    expect(text.endsWith("}\n")).toBe(true);
    SkillManifestSchema.parse(JSON.parse(text));
  });

  it("orders stages, drops empty rows, leaves out unset fields and keeps unknown keys", () => {
    const raw = { name: "unfolded-y", kind: "recipe", description: "Y.", license: "MIT" };
    const form = manifestToForm(raw);
    expect(form.producesType).toBe("");
    const text = formToManifestJson(
      {
        ...form,
        stages: ["visuals", "script"],
        inputs: ["A machine", "  "],
        samples: [{ title: "", path: "", url: "" }],
      },
      raw,
    );
    expect(JSON.parse(text)).toEqual({
      name: "unfolded-y",
      kind: "recipe",
      description: "Y.",
      stages: ["script", "visuals"],
      inputs: ["A machine"],
      license: "MIT",
    });
    expect(parseManifestObject("[1]")).toBeNull();
    expect(parseManifestObject("{")).toBeNull();
  });
});

describe("skill.json as a form", () => {
  it("edits what the skill declares and writes the same changes to the raw file", async () => {
    const { db, drafts } = skillDraftsSetup();
    const { user } = renderApp(draftPath(draftIds.ready), db);
    const declares = await screen.findByRole("region", { name: "What it declares" });
    await user.click(within(declares).getByRole("button", { name: "Edit as form" }));

    const form = await screen.findByRole("group", { name: "skill.json" });
    expect(within(form).getByRole("textbox", { name: "Name" })).toHaveValue(
      "unfolded-mildly-elsewhere-style",
    );
    expect(within(form).getByRole("combobox", { name: "Produces" })).toHaveTextContent("Reel");
    const label = within(form).getByRole("textbox", { name: "What people call it" });
    expect(label).toHaveValue("Build Ladder reel");
    expect(within(form).getByRole("checkbox", { name: "Script" })).toBeChecked();
    expect(within(form).getByRole("checkbox", { name: "Visuals" })).toBeChecked();

    await user.clear(label);
    await user.type(label, "Hole ladder reel");
    await user.click(within(form).getByRole("checkbox", { name: "Voice" }));
    await user.click(within(form).getByRole("button", { name: "Remove cm.say" }));
    await user.click(within(form).getByRole("button", { name: "Add a tool" }));
    await user.type(await screen.findByRole("combobox", { name: "Find a tool" }), "cm.sfx");
    await user.click(await screen.findByRole("option", { name: "cm.sfx" }));
    expect(within(form).getByRole("list", { name: "Tools" })).toHaveTextContent("cm.sfx");
    await user.click(within(form).getByRole("button", { name: "Add an input" }));
    await user.type(within(form).getByRole("textbox", { name: "Input 3" }), "A narrator");

    // The side card follows the unsaved manifest.
    expect(within(declares).getByText('Reel · "Hole ladder reel"')).toBeInTheDocument();
    expect(within(declares).getByText("Script, Voice, Visuals")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Raw" }));
    const raw = screen.getByRole("textbox", { name: "skill.json" }) as HTMLTextAreaElement;
    const written = JSON.parse(raw.value);
    expect(written).toMatchObject({
      produces: { type: "reel", label: "Hole ladder reel" },
      stages: ["script", "voice", "visuals"],
      tools: ["cm.sfx"],
      inputs: [
        "The machine or structure to build",
        "The analysis of a reference reel",
        "A narrator",
      ],
    });

    // A raw edit fills the form again.
    fireEvent.change(raw, {
      target: { value: raw.value.replace('"Hole ladder reel"', '"Tunnel reel"') },
    });
    await user.click(screen.getByRole("radio", { name: "Form" }));
    expect(
      within(await screen.findByRole("group", { name: "skill.json" })).getByRole("textbox", {
        name: "What people call it",
      }),
    ).toHaveValue("Tunnel reel");

    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => {
      const file = drafts.drafts
        .find((draft) => draft.id === draftIds.ready)
        ?.files.find((entry) => entry.path === "skill.json");
      expect(JSON.parse(file?.content ?? "{}").produces.label).toBe("Tunnel reel");
    });
  });

  it("shows a published draft's manifest as a form that cannot be changed", async () => {
    const { db } = skillDraftsSetup();
    const { user } = renderApp(draftPath(draftIds.published), db);
    const declares = await screen.findByRole("region", { name: "What it declares" });
    await user.click(within(declares).getByRole("button", { name: "View as form" }));
    const form = await screen.findByRole("group", { name: "skill.json" });
    expect(form).toBeDisabled();
    expect(within(form).queryByRole("button", { name: "Add a tool" })).not.toBeInTheDocument();
  });
});
