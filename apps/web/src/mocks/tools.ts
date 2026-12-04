import {
  isRunnableTool,
  type PublishedToolCatalog,
  type ToolCatalog,
  type ToolCatalogResponse,
  type ToolCatalogTool,
  type ToolCatalogUsage,
  type ToolEntry,
  toolArgsJsonSchema,
} from "@loomcast/contracts";

// Fixtures for Studio > Tools, written from the spec (sections 5d and 7e) before the API serves
// the catalogue. `MOCK_TOOL_CATALOG` is what `cm tools sync` publishes; `mockToolCatalogResponse`
// is what `GET /api/tools` answers for it. The MSW handler lives beside the page that uses it.

const flag = (
  name: string,
  type: ToolEntry["flags"][number]["type"],
  description: string,
  extra: Partial<ToolEntry["flags"][number]> = {},
): ToolEntry["flags"][number] => ({
  name,
  short: null,
  type,
  default: null,
  description,
  ...extra,
});

function tool(entry: Partial<ToolEntry> & Pick<ToolEntry, "id" | "usage" | "group" | "summary">) {
  return {
    aliases: [],
    status: "done",
    descriptionMd: null,
    flags: [],
    subcommands: [],
    outputs: [],
    needs: [],
    docs: "docs/cli.md",
    ...entry,
  } satisfies ToolEntry;
}

/** A small catalogue as Content Machine publishes it: every group, a planned command, aliases. */
export const MOCK_TOOL_CATALOG: ToolCatalog = {
  source: "content-machine",
  version: "0.19.0",
  groups: [
    { id: "download", title: "Download & decode", description: "Fetch posts and take them apart." },
    { id: "analyze", title: "Analyse", description: "How a video was made, shot by shot." },
    { id: "research", title: "Research", description: "Pages, niches and ideas." },
    { id: "audio", title: "Audio", description: "Voices, effects and music, made locally." },
    { id: "reels", title: "Reels", description: "Safe areas, checks and the upload master." },
    { id: "publish", title: "Publish", description: "Plans and schedules posts through Loomcast." },
    { id: "brands", title: "Brands & skills", description: "Pages, kits and skills." },
    { id: "system", title: "System", description: "Checks and the local API." },
  ],
  tools: [
    tool({
      id: "cm.download",
      usage: "cm download <url>...",
      aliases: ["dl"],
      group: "download",
      summary: "Detects the platform, downloads to library/ and writes meta.json.",
      flags: [
        flag("info-only", "bool", "Fetch the post's details without the media."),
        flag("force", "bool", "Download again even when the item exists."),
        flag("strategy", "string", "Force one strategy of the chain."),
      ],
      subcommands: [
        {
          id: "cm.download.strategies",
          usage: "cm download strategies",
          summary: "Lists each platform's strategy chain.",
        },
      ],
      outputs: [
        "library/<platform>/<handle>/<id>/meta.json",
        "library/<platform>/<handle>/<id>/video.mp4",
      ],
      needs: ["yt-dlp", "ffmpeg"],
    }),
    tool({
      id: "cm.decode",
      usage: "cm decode <url|item-dir|video-file>",
      group: "download",
      summary: "Runs split, transcribe, scenes, frames and timeline.",
      descriptionMd: "Each step is also a subcommand, such as `cm decode transcribe <dir>`.",
      flags: [
        flag("force", "bool", "Decode again even when the outputs exist."),
        flag("interval", "float", "Seconds between sampled frames.", { default: "1" }),
        flag("max-frames", "int", "Most frames to sample.", { default: "60" }),
      ],
      outputs: ["decode/transcript.json", "decode/timeline.json", "decode/frames/"],
      needs: ["ffmpeg", "mlx-whisper"],
    }),
    tool({
      id: "cm.analyze",
      usage: "cm analyze <url|item-dir|video-file>",
      aliases: ["analyse"],
      group: "analyze",
      summary: "Breaks a video down shot by shot and writes a remake workflow.",
      flags: [
        flag("lang", "string", "The spoken language.", { default: "en" }),
        flag("no-ocr", "bool", "Skip reading on-screen text."),
        flag("no-stems", "bool", "Skip splitting voice, music and effects."),
        flag("deep", "bool", "Use the logged-in browser (never from Loomcast)."),
      ],
      subcommands: [
        {
          id: "cm.analyze.review",
          usage: "cm analyze review <item-dir>",
          summary: "Records what was checked by eye.",
        },
      ],
      outputs: ["analysis/report.md", "analysis/VIDEO.md", "analysis/workflow.md"],
      needs: ["ffmpeg", "mlx-whisper", "rea-video"],
      docs: "docs/analyze.md",
    }),
    tool({
      id: "cm.research.page",
      usage: "cm research page <url>",
      group: "research",
      summary: "A profile run plus the page report.",
      flags: [flag("push", "string", "Send the report to a brand in Loomcast.")],
      docs: "docs/research.md",
    }),
    tool({
      id: "cm.say",
      usage: "cm say [text] | --file | --lines",
      group: "audio",
      summary: "Speaks text locally in a saved, built-in or described voice.",
      flags: [
        flag("voice", "string", "A saved voice."),
        flag("emotion", "string", "A voice style or model emotion."),
        flag("speed", "float", "Speaking speed.", { default: "1.0" }),
      ],
      outputs: ["audio/<name>.wav"],
      needs: ["audio-engine"],
      docs: "docs/audio.md",
    }),
    tool({
      id: "cm.sfx",
      usage: "cm sfx <prompt>",
      group: "audio",
      summary: "Sound effects from a prompt.",
      flags: [flag("seconds", "float", "Length.", { short: "s" })],
      needs: ["stable-audio"],
    }),
    tool({
      id: "cm.reel.check",
      usage: "cm reel check <video>",
      group: "reels",
      summary: "Checks format, bitrate and loudness and draws the covered areas.",
      docs: "docs/reels.md",
    }),
    tool({
      id: "cm.post.schedule",
      usage: "cm post schedule <content-dir>",
      group: "publish",
      summary: "Schedules a post on its channels after a confirmation.",
      flags: [flag("yes", "bool", "Confirm."), flag("at", "string", "When to post.")],
      docs: "docs/publish.md",
    }),
    tool({
      id: "cm.library.show",
      usage: "cm library show <item>",
      group: "download",
      status: "planned",
      summary: "Shows one item and its decode state.",
      docs: null,
    }),
    tool({
      id: "cm.skills.sync",
      usage: "cm skills sync [--brand b] [--only name,...] [--yes]",
      group: "brands",
      summary: "Publishes new and changed skills to Loomcast.",
    }),
    tool({
      id: "cm.doctor",
      usage: "cm doctor [--offline]",
      group: "system",
      summary: "Checks the tools, the workspace, the token and the server.",
      flags: [flag("offline", "bool", "Skip the server checks.")],
    }),
  ],
  dependencies: [
    {
      id: "ffmpeg",
      name: "ffmpeg / ffprobe",
      kind: "binary",
      summary: "Cuts, converts and measures audio and video.",
      usedBy: ["cm.download", "cm.decode", "cm.analyze"],
      url: "https://ffmpeg.org",
    },
    {
      id: "yt-dlp",
      name: "yt-dlp",
      kind: "binary",
      summary: "Downloads public posts.",
      usedBy: ["cm.download"],
      url: "https://github.com/yt-dlp/yt-dlp",
    },
    {
      id: "mlx-whisper",
      name: "mlx-whisper",
      kind: "model",
      summary: "Transcribes speech on Apple silicon.",
      usedBy: ["cm.decode", "cm.analyze"],
      url: null,
    },
    {
      id: "rea-video",
      name: "rea-video",
      kind: "model",
      summary: "Describes each shot of a video.",
      usedBy: ["cm.analyze"],
      url: null,
    },
    {
      id: "audio-engine",
      name: "Audio engine",
      kind: "library",
      summary: "Local speech models: audio8, qwen3, ming3, omnivoice.",
      usedBy: ["cm.say"],
      url: null,
    },
    {
      id: "stable-audio",
      name: "Stable Audio 3",
      kind: "model",
      summary: "Sound effects and music from a prompt.",
      usedBy: ["cm.sfx"],
      url: null,
    },
    {
      id: "blender",
      name: "Blender",
      kind: "binary",
      summary: "Renders 3D scenes headless, frame by frame.",
      usedBy: [],
      url: "https://www.blender.org",
    },
    {
      id: "loomcast",
      name: "Loomcast",
      kind: "service",
      summary: "Schedules posts and keeps the skills registry.",
      usedBy: ["cm.post.schedule", "cm.skills.sync"],
      url: null,
    },
  ],
};

/** Usage of the mock workspace's progress reports, by tool id. */
export const MOCK_TOOL_USAGE: Record<string, ToolCatalogUsage> = {
  "cm.analyze": { items: 6, lastUsedAt: "2026-11-30T10:00:00.000Z" },
  "cm.say": { items: 18, lastUsedAt: "2026-12-02T08:30:00.000Z" },
  "cm.reel.check": { items: 9, lastUsedAt: "2026-12-01T16:45:00.000Z" },
};

/** A catalogue tool as `GET /api/tools` serves it. */
export function toCatalogTool(
  entry: ToolEntry,
  usage: Record<string, ToolCatalogUsage> | null,
): ToolCatalogTool {
  const runnable = isRunnableTool(entry.id);
  return {
    ...entry,
    runnable,
    argsSchema: isRunnableTool(entry.id) ? toolArgsJsonSchema(entry.id) : null,
    usage: usage === null ? null : (usage[entry.id] ?? { items: 0, lastUsedAt: null }),
  };
}

/** `GET /api/tools` for `catalog`; with `usage`, as for a named workspace. */
export function mockToolCatalogResponse(
  catalog: ToolCatalog | null = MOCK_TOOL_CATALOG,
  options: { usage?: Record<string, ToolCatalogUsage> | null; publishedAt?: string } = {},
): ToolCatalogResponse {
  if (catalog === null) return { catalog: null };
  const usage = options.usage === undefined ? MOCK_TOOL_USAGE : options.usage;
  const published: PublishedToolCatalog = {
    source: catalog.source,
    version: catalog.version,
    checksum: "5f".repeat(32),
    publishedAt: options.publishedAt ?? "2026-12-02T09:00:00.000Z",
    groups: catalog.groups,
    tools: catalog.tools.map((entry) => toCatalogTool(entry, usage)),
    dependencies: catalog.dependencies,
  };
  return { catalog: published };
}
