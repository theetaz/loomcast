# Studio tools: how they run

A studio project (Studio > Projects) holds one production: its sources, the tool runs on them, what
they produced, notes and comments. This page describes how a **tool run** works: who may start
one, where `cm` runs, how progress and outputs come back, and what can go wrong. The studio agent's
side is in [the agent's README](../apps/studio-agent/README.md#studio-tools); the MCP tools are
listed in the [MCP reference](mcp.md).

## The decision

`cm`, the Content Machine command line, runs only on a Mac that runs the studio agent. The server
never runs it. A request to run a tool becomes a row in `studio_runs` and a `tool.run` job; the
dispatcher hands the job to an agent that advertises `tool.run`; the agent runs `cm`, streams its
progress and uploads a fixed set of outputs as `studio_artifacts`. The web app, Chat and MCP clients
all read the same rows and the same live events.

```
 Web app ──REST──────────────────────────┐
 Chat (producer session) ──MCP studio.run_tool──┤
 Outside agent (MCP client) ──MCP────────┤
                                         ▼
                     studio service ── studio_runs row (queued)
                                         │ run executor: enqueue "tool.run" {tool, args, target}
                                         ▼
                     jobs + dispatcher ── bridge /bridge/v1 (job.assign + job token)
                                         ▼
                     studio agent: tool.run handler
                       1 checks the payload against the tool registry again
                       2 builds a fixed argv (no shell) and runs cm … --json --progress ndjson
                       3 turns cm's NDJSON progress into durable status events
                       4 collects a fixed set of output files for that tool
                       5 uploads them with the job token (studio.add_artifact, PUT, finalize)
                       6 job.complete {summary, data, artifactIds, cmVersion}
                                         ▼
                     tool.run job hooks: the run follows its job, source facts, live events
                                         ▼
                     SSE /api/stream → web app; studio.get_run → Chat and MCP clients
```

Reused as they are: the jobs table and service, the dispatcher, leases, heartbeats, durable events
and acks, the outbox and journal, job tokens, `job.cancel`, the agent's upload client,
`asset.get_url` and the live stream. New: one job type, one concurrency class, one agent handler
with a table of tools, and the studio rows.

An agent that sits on the same Mac and runs `cm` itself (Claude Code in the Content Machine
repository, for example) does not go through the queue: it records what it ran with
`studio.record_run` and adds the outputs with `studio.add_artifact`. Those runs have
`executor: "external"`.

## What can run

The registry is `toolRegistry` in `packages/contracts/src/studio/tools.ts`. Each runnable tool has
a strict schema of typed arguments (booleans, numbers and enums only; never a path, a flag string
or free text), the source it runs on, the stage a run is filed under and a timeout.

| Tool | Arguments | Runs on | Timeout |
|---|---|---|---|
| `cm.download` | `infoOnly`, `force` | a source | 10 min |
| `cm.decode` | `force`, `interval` (0.2 to 10 s), `maxFrames` (1 to 200) | a source | 20 min |
| `cm.analyze` | `lang` (`en`, `zh`), `force`, `noOcr`, `noStems` | a source | 30 min |

The agent maps the arguments to fixed flags (`apps/studio-agent/src/tools/registry.ts`). The
target always comes last, after `--`, so no value can add a flag:

| Tool | argv after the `cm` binary |
|---|---|
| `cm.download` | `download [--info-only] [--force] --json --progress ndjson -- <target>` |
| `cm.decode` | `decode [--force] [--interval=<s>] [--max-frames=<n>] --json --progress ndjson -- <target>` |
| `cm.analyze` | `analyze [--lang=en\|zh] [--force] [--no-ocr] [--no-stems] --json --progress ndjson -- <target>` |

**Never runnable from Loomcast:** `cm post schedule|reschedule|cancel` (scheduling stays in the
Calendar with its confirmation), `cm brand new`, `cm skills sync`, `cm loomcast call`, `cm serve`,
`cm cookies`, and `--deep` or `--cookies` on any command. A post that needs a login fails with
`login_required`; the owner runs it on the Mac by hand and an agent records the run.

## Sources and targets

A run names one of the project's sources. The server resolves the target from it:

- a **link** source gives `{kind: "url", url}`. The link must pass `isStudioSourceUrl`: an `https`
  link to instagram.com, facebook.com, fb.watch, threads.net, threads.com, tiktok.com,
  youtube.com, youtu.be, x.com or twitter.com (and their `www.` and `m.` forms), with no
  credentials, port or other tricks. The agent checks it again;
- an **upload** source gives `{kind: "asset", assetId, filename}`. The agent downloads the file
  through `asset.get_url`, checks its SHA-256 and runs `cm` on the local copy in
  `<workspaceRoot>/projects/<workspaceId>/studio/<studioProjectId>/sources/<assetId>/`;
- a **Library item** or **Knowledge reference** source is refused with `422 unsupported_source`
  in phase 1.

Bad arguments, a missing source or a source of another project are `400 validation_failed`; a run
on an archived project is `409`.

## The job

`tool.run` is a job type of its own (`packages/contracts/src/jobs/registry.ts`):

| Field | Value |
|---|---|
| Payload | `{workspaceId, studioProjectId, runId, tool, args, target}`; the args are checked against the tool's schema and the target must suit the tool |
| Result | `{summary, data, artifactIds, cmVersion}`; `data` holds small facts (at most 64 KiB) |
| Durable events | `status`, `log` |
| Timeout | 45 minutes |
| Retry | 2 attempts; a lost lease requeues the job |
| Concurrency class | `tool` |
| MCP access | `read_write` (the job token uploads the outputs) |

The run executor (`apps/api/src/modules/studio/executor.ts`) enqueues one job per run, created for
the user who asked (a token's own user), with `studio.run:<runId>` as its idempotency key, and
stores the job's id on the run.

### Its own concurrency class

Each agent advertises free slots per class: `producer` (chat turns, producer steps), `render`
(voice, render, skills sync) and `tool`. The dispatcher claims each class on its own, so a
45-minute render or a chat turn never blocks an analysis, and the other way round. A chat turn
holds a `producer` slot and the run it queues holds a `tool` slot, so one agent can do both at
once.

- An agent's `concurrency.tool` defaults to 1. A Mac that should never run tools sets it to 0.
- With two paired Macs, a run goes to whichever has a free `tool` slot and advertises `tool.run`.
  Each Mac keeps its own `library/`; the uploaded outputs are the same either way.
- An agent built before the `tool` class sends no `tool` credits, which read as 0, so it is never
  handed a `tool.run` job.
- An agent without a usable `cm` (checked with `cm doctor --offline --json` at start-up) does not
  advertise `tool.run` at all.

### A run follows its job

The job hooks (`apps/api/src/modules/jobs/handlers/tool-run.ts`) keep the run in step:

| Job | Run |
|---|---|
| queued, no agent online | `queued`, with no time limit (the run row and the footer say why) |
| accepted by an agent | `running`, with the agent's device and start time |
| `status` event | `progress = {phase, fraction}` from the event's state and share done |
| lease lost, requeued | back to `queued`, progress cleared |
| succeeded | `succeeded` with the summary and data; the facts in `data` (duration, shots, handle, `cmItem`, …) are merged into the source |
| failed | `failed` with the job's error |
| cancelled | `cancelled` with the job's error |

A run that has ended is never moved again, whatever order the hooks run in. Every change publishes
`studio.run.updated`; an ended run also publishes `studio.project.updated`, and new source facts
`studio.source.changed`. When the run was asked for in Chat, success appends an `event` message to
the conversation ("cm analyze finished: 14 shots, 71 s. Open the project."), so the conversation
hears about a run that outlasted the turn.

### Cancelling

`studio.runs.cancel` (REST) and `studio.cancel_run` (MCP) ask the job to stop. A queued job ends
at once; a running one gets `job.cancel`, and the agent kills `cm`'s process group. The run then
reads `cancelled`.

## On the Mac

The `tool.run` handler (`apps/studio-agent/src/jobs/tool-run.ts`):

1. Checks the payload against the registry again and, for a link, `isStudioSourceUrl`.
2. For an upload, downloads it through `asset.get_url` and checks its SHA-256.
3. Runs `cm` with `execFile` semantics: no shell, the argv above, `cmRoot` as the working
   directory, and an environment of `PATH`, `HOME`, `LANG`, `CM_ROOT` and the proxy variables only.
   Nothing from the job reaches the environment, and the job token never does.
4. Reads stdout as one JSON document (at most 64 MiB). Each stderr line that parses as
   `{"phase","done","total","message"}` becomes a `status` event, at most one a second and one per
   phase change; other lines go to `log` events, and the last 200 are kept for the run's Details.
5. Collects the tool's outputs (below), uploads them and completes the job.

### What is collected

Each file is resolved with `realpath` and must be inside `<cmRoot>/library`; a symlink that points
elsewhere fails the run. Text is sent inline (at most 512 KiB a file); files are uploaded as
`studio` assets (images at most 20 MB each, any file at most 500 MB). A missing optional file is
skipped; a missing required one fails the run.

| Tool | Artifacts (role → kind) |
|---|---|
| `cm.download` | `download.meta` → data (`meta.json`, required); `download.media` → video, for a link target only, at most 300 MB |
| `cm.decode` | `decode.transcript` → document (timed text); `decode.timeline` → data (required); `decode.frames` → up to 24 images, evenly spread |
| `cm.analyze` | `analysis.workflow` → document (`workflow.md`, required); `analysis.video` (`VIDEO.md`), `analysis.report` (`report.md`), `analysis.script` (`voiceover.txt`) → documents; `analysis.storyboard` → image; `analysis.shots` → up to 40 contact sheets; `analysis.workflow-data` → data (`workflow.json`) |

Not uploaded: `breakdown.json`, stems, `sfx/` and `report.html`. The run's `data.cmItem` names
where they are on the Mac, such as `library/instagram/<handle>/<id>/analysis`.

### Uploading without doubles

The agent adds each output with `studio.add_artifact` and its job token, which may write to its
own run only. A file comes back with upload instructions: the agent PUTs the bytes with exactly
the returned headers, then calls `studio.finalize_artifact`, which checks the size and SHA-256.
Within a run, the same role with the same text or the same SHA-256 returns the stored artifact
(and no upload when the bytes are stored), so a requeued job uploads nothing twice and `cm` itself
skips the steps it has already done.

## Waiting for a run

`studio.get_run {runId, waitSeconds}` holds its answer until the run ends or `waitSeconds` (at most
50) pass, so an agent waits without polling in a loop. It listens for the run's
`studio.run.updated` events before it reads the run, so a run that ends in between is not missed;
an ended run answers at once.

```
studio.create_project {workspaceId, title, sourceUrl}
studio.run_tool {studioProjectId, tool: "cm.analyze", sourceId}
studio.get_run {runId, waitSeconds: 50}     (repeat while queued or running)
studio.get_artifact {artifactId: <analysis.workflow>}
studio.add_note {studioProjectId, title, bodyMd}
```

## Failures

| What happened | The run |
|---|---|
| No studio agent online, or none with a free `tool` slot | Waits as `queued` |
| No agent has `cm` | Waits as `queued`; no agent advertises `tool.run` |
| The agent rejects the payload | `failed`, with the reason |
| `cm` exits with 1 | `failed`, the tail of `cm`'s stderr as the message, not retryable |
| `cm` exits with 2 or 3 | `failed`: "cm does not support this" |
| The post needs a login | `failed` with `login_required`; run it on the Mac and record it |
| The run passes its timeout | `failed` with `timeout` |
| The agent goes away mid-run | Back to `queued` once its lease expires, then runs again |
| An upload fails after `cm` succeeded | `failed` with `upload_failed`, retryable; the next attempt skips the `cm` work |

## Trust and secrets

- Captions, transcripts, on-screen text and analysis reports come from third-party posts. They are
  stored and shown as text. `studio.get_artifact` marks a run's text `untrusted: true` and, in its
  text answer, wraps it in an `<untrusted_artifact_text>` frame that the text cannot close.
- The job carries no secret besides the job token, which lives in the agent's memory for the job
  only and is never put in `cm`'s environment, so `cm`'s output cannot contain it. `cm` reads its
  own token file. Tool arguments cannot hold a secret because they cannot hold free text.
- Log events hold `cm`'s stderr only, cut to the event limit.
