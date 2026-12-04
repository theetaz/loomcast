import {
  type ActorRef,
  type SkillDraft,
  type SkillDraftCheck,
  type SkillDraftMakes,
  type SkillDraftStatus,
  type SkillDraftSummary,
  type SkillFile,
  type SkillManifestInput,
  STUDIO_SKILL_TOOL,
  type StudioRun,
} from "@loomcast/contracts";
import { mockStudioRun, STUDIO_MOCK_IDS } from "./studio";
import { MOCK_MACBOOK, STUDIO_RUN_MOCK_IDS } from "./studio-runs";

// Fixtures for Studio > Skills > Drafts and the draft review page, written from the spec
// (section 3g) before the API serves them. One draft per status, drafted from `studioSeed`'s B-2
// project; the checks cover every level, including the "matches the source" warning with lines.
// `skill-draft-handlers.ts` serves them; `runs` are the author runs, added to the mock studio.

/** The fixed ids of `skillDraftsSeed`. */
export const SKILL_DRAFT_MOCK_IDS = {
  drafting: "f1a2b3c4-d5e6-47f8-a901-b2c3d4e5f601",
  ready: "f1a2b3c4-d5e6-47f8-a901-b2c3d4e5f602",
  failed: "f1a2b3c4-d5e6-47f8-a901-b2c3d4e5f603",
  published: "f1a2b3c4-d5e6-47f8-a901-b2c3d4e5f604",
  discarded: "f1a2b3c4-d5e6-47f8-a901-b2c3d4e5f605",
  authorRun: "f1a2b3c4-d5e6-47f8-a901-b2c3d4e5f6a1",
  failedRun: "f1a2b3c4-d5e6-47f8-a901-b2c3d4e5f6a2",
  doneRun: "f1a2b3c4-d5e6-47f8-a901-b2c3d4e5f6a3",
} as const satisfies Record<SkillDraftStatus | "authorRun" | "failedRun" | "doneRun", string>;

const OWNER: ActorRef = { kind: "user", userId: null, label: "Nipun" };

function minutesAgo(minutes: number, now: number): string {
  return new Date(now - minutes * 60_000).toISOString();
}

/** What `skill.json` declares for each choice of "What it makes". */
function manifestFor(name: string, makes: SkillDraftMakes): SkillManifestInput {
  const base = {
    name,
    kind: "skill" as const,
    description: "Write a Build Ladder script in the style of @mildly.elsewhere's hole series.",
    tools: ["cm.say"],
    inputs: ["The machine or structure to build", "The analysis of a reference reel"],
    origin: "ours" as const,
    samples: [{ title: "Hole to tunnel beat sheet", path: "samples/hole-breakdown.md" }],
  };
  switch (makes) {
    case "script":
      return {
        ...base,
        produces: { type: "script", label: "Build Ladder script" },
        stages: ["script"],
      };
    case "visuals":
      return { ...base, produces: { type: "reel", label: "Shot plan" }, stages: ["visuals"] };
    case "both":
      return {
        ...base,
        produces: { type: "reel", label: "Build Ladder reel" },
        stages: ["script", "visuals"],
      };
  }
}

/** The files an author run writes: SKILL.md, skill.json, a sample and, for visuals, a template. */
export function mockSkillDraftFiles(name: string, makes: SkillDraftMakes = "script"): SkillFile[] {
  const files: SkillFile[] = [
    {
      path: "SKILL.md",
      content: `---
name: ${name}
description: Write a Build Ladder script in the style of the hole series.
---

# ${name}

## When to use
A 70-second reel where the viewer builds a machine one problem at a time.

## Steps
1. Hook: a question over the finished machine ("Do you know how…?").
2. Rungs: "If you… But… So…", one problem per 8 to 10 seconds.
   If you dig a hole sideways, you have a cave.
3. Close: "Congratulations! You have built a…".

## Never copy
The source's own sentences, jokes or on-screen text.
`,
    },
    { path: "skill.json", content: `${JSON.stringify(manifestFor(name, makes), null, 2)}\n` },
    {
      path: "samples/hole-breakdown.md",
      content:
        "| Beat | Time | Problem | Fix |\n|---|---|---|---|\n| 1 | 0:03 | But the roof falls in. | Steel ring |\n",
    },
  ];
  if (makes !== "script") {
    files.push({
      path: "templates/shot-plan.md",
      content:
        "| Shot | Seconds | Failure on the machine | Fix | Re-test |\n|---|---|---|---|---|\n",
    });
  }
  return files;
}

export function mockSkillDraft(
  overrides: Partial<SkillDraft> & Pick<SkillDraft, "id" | "workspaceId" | "name">,
): SkillDraft {
  const at = overrides.updatedAt ?? new Date().toISOString();
  return {
    studioProjectId: STUDIO_MOCK_IDS.b2,
    kind: "skill",
    files: mockSkillDraftFiles(overrides.name),
    status: "ready",
    basedOn: null,
    sourceArtifactIds: [STUDIO_RUN_MOCK_IDS.scriptFinal],
    runId: SKILL_DRAFT_MOCK_IDS.doneRun,
    publishedSkill: null,
    createdBy: OWNER,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

/** A draft as the list shows it. */
export function toSkillDraftSummary({ files, ...draft }: SkillDraft): SkillDraftSummary {
  return {
    ...draft,
    fileCount: files.length,
    bytes: files.reduce((total, file) => total + new TextEncoder().encode(file.content).length, 0),
  };
}

/** Checks of a draft that can be published, with the "matches the source" warning. */
export function mockSkillDraftChecks(draft: SkillDraft): SkillDraftCheck[] {
  const bytes = toSkillDraftSummary(draft).bytes;
  return [
    { id: "manifest", level: "ok", message: "skill.json is valid" },
    { id: "skill_md", level: "ok", message: "SKILL.md has its front matter" },
    { id: "name", level: "ok", message: "Name is free" },
    {
      id: "size",
      level: "ok",
      message: `${draft.files.length} files, ${Math.ceil(bytes / 1024)} KB of 1 MiB`,
    },
    { id: "tools", level: "ok", message: "Every tool is in the catalogue" },
    { id: "samples", level: "ok", message: "Every sample file exists" },
    {
      id: "source_match",
      level: "warning",
      message: "2 lines match the source transcript",
      lines: [
        { path: "SKILL.md", line: 14, text: "If you dig a hole sideways, you have a cave." },
        { path: "samples/hole-breakdown.md", line: 3, text: "But the roof falls in." },
      ],
    },
  ];
}

/** Checks that block publishing: an invalid manifest and an unknown tool. */
export const MOCK_FAILING_SKILL_DRAFT_CHECKS: SkillDraftCheck[] = [
  { id: "manifest", level: "error", message: "skill.json: produces.type must be a known output" },
  { id: "skill_md", level: "ok", message: "SKILL.md has its front matter" },
  { id: "tools", level: "error", message: "cm.teleport is not in the tools catalogue" },
];

/** The drafts of one workspace, the checks of each by draft id, and their author runs. */
export interface MockSkillDrafts {
  drafts: SkillDraft[];
  checks: Record<string, SkillDraftCheck[]>;
  runs?: StudioRun[];
}

/**
 * The `skill-author` runs of the seed: one drafting on the MacBook Pro, one that failed, and the
 * one that wrote the ready drafts.
 */
export function mockAuthorRuns(workspaceId: string, now = Date.now()): StudioRun[] {
  const base = {
    workspaceId,
    studioProjectId: STUDIO_MOCK_IDS.b2,
    kind: "skill" as const,
    tool: STUDIO_SKILL_TOOL,
    toolLabel: "skill-author",
    skill: { name: "skill-author", version: 2 },
    stage: null,
    args: { purpose: "skill_draft" },
    deviceId: MOCK_MACBOOK.id,
    device: MOCK_MACBOOK,
  };
  return [
    mockStudioRun({
      ...base,
      id: SKILL_DRAFT_MOCK_IDS.authorRun,
      status: "running",
      progress: { phase: "writing SKILL.md" },
      createdAt: minutesAgo(1, now),
      startedAt: minutesAgo(1, now),
    }),
    mockStudioRun({
      ...base,
      id: SKILL_DRAFT_MOCK_IDS.failedRun,
      status: "failed",
      error: {
        code: "cm_failed",
        message: "The session ended before it saved SKILL.md.",
        retryable: true,
      },
      createdAt: minutesAgo(65, now),
      startedAt: minutesAgo(64, now),
      finishedAt: minutesAgo(60, now),
    }),
    mockStudioRun({
      ...base,
      id: SKILL_DRAFT_MOCK_IDS.doneRun,
      status: "succeeded",
      summary: "Drafted the skill.",
      createdAt: minutesAgo(40, now),
      startedAt: minutesAgo(39, now),
      finishedAt: minutesAgo(18, now),
    }),
  ];
}

/** One draft per status, newest change first. */
export function skillDraftsSeed(
  workspaceId: string,
  workspaceSlug: string,
  now = Date.now(),
): MockSkillDrafts {
  const name = (suffix: string) => `${workspaceSlug}-${suffix}`;
  const drafting = mockSkillDraft({
    id: SKILL_DRAFT_MOCK_IDS.drafting,
    workspaceId,
    name: name("gears-style"),
    files: [],
    status: "drafting",
    runId: SKILL_DRAFT_MOCK_IDS.authorRun,
    updatedAt: minutesAgo(1, now),
    createdAt: minutesAgo(1, now),
  });
  const ready = mockSkillDraft({
    id: SKILL_DRAFT_MOCK_IDS.ready,
    workspaceId,
    name: name("mildly-elsewhere-style"),
    files: mockSkillDraftFiles(name("mildly-elsewhere-style"), "both"),
    updatedAt: minutesAgo(18, now),
    createdAt: minutesAgo(40, now),
  });
  const failed = mockSkillDraft({
    id: SKILL_DRAFT_MOCK_IDS.failed,
    workspaceId,
    name: name("b2-cutaway-style"),
    files: [],
    status: "failed",
    runId: SKILL_DRAFT_MOCK_IDS.failedRun,
    updatedAt: minutesAgo(60, now),
    createdAt: minutesAgo(65, now),
  });
  const published = mockSkillDraft({
    id: SKILL_DRAFT_MOCK_IDS.published,
    workspaceId,
    name: name("hole-ladder-style"),
    status: "published",
    publishedSkill: { name: name("hole-ladder-style"), version: 1 },
    updatedAt: minutesAgo(3 * 24 * 60, now),
    createdAt: minutesAgo(3 * 24 * 60 + 30, now),
  });
  const discarded = mockSkillDraft({
    id: SKILL_DRAFT_MOCK_IDS.discarded,
    workspaceId,
    name: name("first-try-style"),
    status: "discarded",
    updatedAt: minutesAgo(7 * 24 * 60, now),
    createdAt: minutesAgo(7 * 24 * 60 + 5, now),
  });
  return {
    drafts: [drafting, ready, failed, published, discarded],
    checks: {
      [ready.id]: mockSkillDraftChecks(ready),
      [failed.id]: MOCK_FAILING_SKILL_DRAFT_CHECKS,
      [published.id]: mockSkillDraftChecks(published),
    },
    runs: mockAuthorRuns(workspaceId, now),
  };
}
