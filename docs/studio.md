# Studio tools: how they run

A studio project (Studio > Projects) holds one production: its sources, the tool runs on them, what
they produced, notes and comments. This page describes how a **tool run** works: who may start
one, where `cm` runs, how progress and outputs come back, and what can go wrong. Later sections
cover the eye review, skill runs, script versions, Send to Library, skill drafts, stage reviews and
storyboards. The studio agent's side is in
[the agent's README](../apps/studio-agent/README.md#studio-tools); the MCP tools are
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
| `cm.analyze` | `lang` (`en`, `zh`), `force`, `noOcr`, `noStems`, `noIntel` (intel is written unless set) | a source | 30 min |

The agent maps the arguments to fixed flags (`apps/studio-agent/src/tools/registry.ts`). The
target always comes last, after `--`, so no value can add a flag:

| Tool | argv after the `cm` binary |
|---|---|
| `cm.download` | `download [--info-only] [--force] --json --progress ndjson -- <target>` |
| `cm.decode` | `decode [--force] [--interval=<s>] [--max-frames=<n>] --json --progress ndjson -- <target>` |
| `cm.analyze` | `analyze [--lang=en\|zh] [--force] [--no-ocr] [--no-stems] [--intel] --json --progress ndjson -- <target>` (`--intel` only where `cm` lists `cm.signature`) |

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

The job hooks (`apps/api/src/modules/jobs/handlers/tool-run.ts`; `studio-review.ts` and
`studio-run-skill.ts` share them) keep the run in step:

| Job | Run |
|---|---|
| queued, no agent online | `queued`, with no time limit (the run row and the footer say why) |
| accepted by an agent | `running`, with the agent's device and start time |
| `status` event | `progress = {phase, fraction}` from the event's state and share done |
| lease lost, requeued | back to `queued`, progress cleared, `attempt` up by one |
| succeeded | `succeeded` with the summary and data; the facts in `data` (duration, shots, handle, `cmItem`, …) are merged into the source |
| failed, kind retried automatically | back to `queued` on its next attempt (see [Automatic retries](#automatic-retries)) |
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
| `cm.analyze` | `analysis.workflow` → document (`workflow.md`, required); `analysis.video` (`VIDEO.md`), `analysis.report` (`report.md`), `analysis.script` (`voiceover.txt`) → documents; `analysis.storyboard` → image; `analysis.shots` → up to 40 contact sheets; `analysis.workflow-data` → data (`workflow.json`); with `--intel`, `analysis.intel` → data (`intel.json` as `PostIntel` v1) and `analysis.keyframes` → image (`keyframes.webp`) |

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

## Asking for a run

`studio.runs.create` (REST) and `studio.run_tool` (MCP) go through `runs.start`:

- **The same request twice.** A `clientRequestId` (a uuid the client makes) the project has seen
  answers the run the first request made: `200` with `reused: true`, no second job.
- **The same tool already active.** The same tool with the same args on the same source while such
  a run is `queued` or `running` answers that run, again `200` and `reused: true`. A finished run
  is never reused: "Run again" makes a new run, with `retryOf` naming the earlier one.
- **Limits.** A project runs at most five runs at a time and a workspace three skill runs (`409`).
- **Follow-ups.** `followUps: ["review"]` on a `cm.analyze` run queues its eye review when it
  succeeds (kept in the run's `data.followUps`).

## Why a run waits

A run carries `device` (the Mac that took it, its name and whether its agent is connected) and,
while `queued`, `wait`:

| `wait.reason` | When |
|---|---|
| `no_agent` | The run has no job yet, or the capacity reader says no Mac is online |
| `no_capable_agent`, `busy`, `device_offline`, `device_busy` | From the devices module's capacity reader (`ModuleDeps.capacity.waitFor(job)`), with `ahead`, `deviceId` and `deviceName` where they apply |
| `backoff` | The job's `not_before` is still ahead: an automatic retry waits until `retryAt` |

## Automatic retries

A failure's kind is the job error's `code` (`STUDIO_ERROR_KINDS`), copied from `cm`'s
`{"ok": false, "error": {"kind", "message", "retryAfterS"}}`. Three kinds are retried as the
**same run**: the run's job hook asks the jobs service for the next attempt
(`jobs.scheduleRetry`: a new job keyed `studio.run:<runId>:<attempt>`, priority 5 and `not_before`
after the delay or the tool's `retryAfterS`), and the run goes back to `queued` with `attempt` up
by one and the failure kept as its error.

| Kind | Attempts | Waits |
|---|---|---|
| `rate_limited` | 3 | 5 min, then 20 min |
| `network` | 2 | 30 s |
| `item_busy` | 2 | 2 min |

Any other kind, or the last attempt, fails the run. "Try now" (`studio.runs.retryNow`) clears the
waiting job's `not_before` (`jobs.releaseNow`) and wakes the dispatcher. That is the only retry of
these kinds: the job lifecycle never puts a job that failed with a studio error kind straight back
in the queue, whatever its `retryable`, except `agent_lost` (a lost lease) and `upload_failed`
(whose next attempt skips `cm`'s work).

## Warnings and partial outputs

A run that succeeds keeps its tool's `warnings` (`[{code, message}]`, such as `stems_failed`) in
`data.warnings` and in `run.warnings`; malformed ones are dropped and at most 50 are kept. A run
asked for in Chat says in its conversation how many warnings it finished with. A run that fails
keeps the outputs it uploaded before failing (`artifactCount`), such as after `output_missing`.

## The eye review

`studio.runs.review` (REST `POST /api/studio/runs/:id/review`, MCP `studio.review_run`) checks a
succeeded `cm.analyze` run by eye: a run of kind `review` (tool `studio.review`, label "Eye
review") on the same source, with `parentRunId` the analysis. Its `studio.review` job carries the
analysis's `cmItem` (which must match `library/<platform>/<account>/<post>`, no `.` or `..`
segment) and is tied to the Mac that ran the analysis (`device_affinity`), because only that Mac
holds it. An active review of the same analysis is answered again. An analysis that asked for it
queues its review once, at priority 5. Cancelling an analysis cancels its queued review. A review
that succeeds merges `reviewed: true`, `shots` and its other facts into the source.

## Skill runs

`runs.runSkill` (REST `POST /api/studio/projects/:id/skill-runs`, MCP `studio.run_skill`) queues a
`studio.run_skill` job: a producer session with the skill loaded and the chosen artifacts as files.

- A stage run needs a text stage (`idea`, `research`, `script`) and a published skill whose
  manifest produces `script`, `ideas`, `analysis` or `research`; anything else is `422
  unsupported_skill`. The run and its payload pin the version it loads.
- Context artifacts must be the project's. By default the run reads the pinned artifacts and the
  newest `analysis.workflow`, `analysis.script`, `analysis.video` and `decode.transcript`, at most
  20.
- A lost lease fails a skill run instead of running it again.

## Script versions

A script is a text artifact with the role `script.draft`; every save is a new artifact at the next
`position` of its role across the project, also when a skill run adds one, so a version is never
overwritten. `studio.artifacts.createText` writes one (origin `user` for a person, `agent` for a
token). A Chat session may write `script.draft` and `notes.*` only. **Mark as final**
(`studio.artifacts.markFinal`) copies a version as a pinned `script.final` (earlier finals are
unpinned) and sets the `script` stage done, unless its status comes from a progress report.

## Send to Library

`studio.artifacts.toLibrary` makes a draft Library item of a `video` or `image` artifact, through
the composer's path (an item with the title and format, then a version whose media is the file),
links it to the project and answers it. The item's media asset points at the object the studio
asset already stores, so no bytes are copied. Nothing is scheduled: scheduling stays on the item
page and the Calendar.

## Skill drafts

A skill drafted from a project (Studio > Skills > Drafts, `skillDrafts.*`,
`apps/api/src/modules/skill-drafts`):

1. **Create** names the skill, what it makes and the artifacts to learn from. The draft starts
   `drafting` and a `skill-author` run (`studio.run_skill`, purpose `skill_draft`) writes its files
   through `skill.save_draft`; only that run's job token may save it while it drafts. When the run
   ends the draft is `ready` or `failed`. A fork of a published skill starts `ready` with its files.
2. **Names.** One live draft (`drafting`, `ready`, `failed`) per name in a workspace; a name another
   workspace publishes is refused unless it starts with this workspace's slug.
3. **Edit** (`PATCH`) replaces the files or the name of a `ready` or `failed` draft, with
   `expectedUpdatedAt` (`409` when stale); an invalid `skill.json` is `422 invalid_manifest`.
4. **Checks** run on every read of `…/checks`: `skill.json` valid and naming the draft, `SKILL.md`
   with front matter, the name rule, sizes (1 MiB), catalogue tools (`cm.*` ids; engines such as
   `blender` pass), sample paths, and every line holding a run of 12 words that also appears in
   the source's third-party text. That last one is a warning; the others are errors and block
   publishing.
5. **Ask for changes** (`revise`) queues another author run; **Discard** cancels the active one.
6. **Publish** is a person's act: the signed-in user (or the owner's `mcp:admin` token over MCP),
   never a job token. The files are published through the skills service (`publishFiles`) as a new
   skill or the next version of this workspace's skill, which queues `skills.sync`; the draft
   becomes `published` and names the version. Published skills are global.

Every change publishes `skill_draft.updated` with the draft as listed.

## Stage reviews

A producer working stage by stage (an outside agent such as the studio agent's producer session,
or a person) can stop for the owner's decision before it moves on: analysis, then the script and
storyboard, then *the owner approves*, then voiceover, visuals and render. The rows are
`studio_reviews` (`apps/api/src/modules/studio/reviews.ts`); each stage keeps every round.

| Field | Meaning |
|---|---|
| `stage` | The `PROGRESS_STEPS` key under review; no new stage is added |
| `round` | 1 for the stage's first review, then one more after each decision |
| `state` | `requested`, `approved` or `changes_requested` |
| `summary` | Markdown from whoever asked: what was made and what to look at |
| `artifactIds` | The project's artifacts to review, in order (at most 50) |
| `requestedBy`, `requestedAt` | Who asked (a person, or an agent under its token's name) and when |
| `decidedBy`, `decidedAt`, `decisionNote` | The person who decided, when, and why (always set for changes) |

- **Asking** (`POST /api/studio/projects/:id/reviews`, MCP `studio.request_review`) sets the stage
  `active`. A stage has at most one open round: asking again while it is open replaces its summary,
  artifacts and asker (`200`); after a decision the next ask is a new round (`201`). An artifact
  outside the project is `400`, an archived project `409`.
- **Approving** (`POST /api/studio/reviews/:id/approve`, optional `note`) sets the stage `done`.
  **Asking for changes** (`POST /api/studio/reviews/:id/request-changes`, `note` required) sets it
  `active` again with the note as the stage's note. Only a signed-in person decides; a decided
  round answers `409` (`review_decided`). A stage whose status comes from a progress report keeps
  its reported status either way.
- **Reading.** `GET /api/studio/projects/:id/reviews` and the project detail's `reviews` list every
  round, newest first. `studio.get_review {studioProjectId, stage, waitSeconds}` answers the
  stage's newest round and the comments made since it was first asked for, on the stage or on its
  artifacts, and holds its answer until a person decides or `waitSeconds` (at most 50) pass. It
  listens for `studio.review.updated` before it reads, as `studio.get_run` does.
- **Live.** Every ask and decision publishes `studio.review.updated` with the review, then
  `studio.project.updated`.

In the web app, a stage whose newest round is open wears an amber eye on the stage map ("Needs
your review") and is listed in the "Waiting for your review" banner over the map; a banner button
opens that stage. The stage view shows its review card: the summary, the outputs to open (a
storyboard opens large), Approve, Request changes with a required note, and the stage's earlier
rounds. Once decided, the stage header shows the newest round in one line.

## Stage map and stage view

The project page draws the ten stages as a **stage map**: nodes on one line joined by connectors.
A node shows the stage's status (done, active, failed, skipped, pending) or an amber eye while a
review waits; the connector after a done or skipped stage is filled. The map is one tab stop (a
`tablist`): the arrow keys, Home and End move the selection, and on a phone it scrolls sideways
with the selected stage in view. The node of the project's current stage carries
`aria-current="step"`.

Selecting a node opens that stage under the map, on the Workspace tab, and puts it in the address
as `?stage=<key>`. Without it the page opens on the stage of the artifact a copied `?artifact=`
link names, else the first stage waiting for review, else the project's current stage.

The **stage view** shows, in order:

- **The header:** the stage's name and mark, Previous and Next, its status (a select, locked with
  "Reported by content-machine" when a progress report sets it), its skill and tool, when it started
  and finished, its newest decided review, its note (edited in place) and Comment, which aims the
  Discussion composer at the stage.
- **The review card**, while one waits on the stage.
- **What the stage itself shows:** on Idea, how the project began (when and how it was started, the
  recipe, its sources as links, the first message in the project's chat) and the brief; on
  Research, the Sources card with every run and the run Outputs card; on Script, the Script card.
- **Stage outputs:** the artifacts filed under the stage (see below), pinned first, drawn by kind
  (documents as markdown, a storyboard as beat cards, images, players). Research leaves out run
  outputs (the run Outputs card opens them) and Script leaves out script versions (the Script card
  shows them).
- **Runs** filed under the stage (`run.stage`), newest first, except on Research.
- **Comments** on the stage (`target {type: "stage", id: <key>}`).

A stage with nothing yet says in one line what will show there. The project's Notes & files card
follows the stage view on every stage.

### Artifact stage

Every artifact carries a nullable `stage`. Whoever writes it may name one (`stage` on
`studio.add_artifact`, `studio.artifacts.createText` and `studio.artifacts.createUpload`); when
they do not, `deriveArtifactStage` in the contracts decides: the stage of the run it came from,
else the stage its role implies (`analysis.*`, `research.*` → research; `script.*`, `storyboard*`
→ script; `voice.*` → voice; `visuals.*`, `look.*`, `still.*` → visuals; `render.*` → render;
`checks.*`, `reelcheck.*` → checks), else null. A final script copies its draft's stage. Migration
`0031_add_artifact_stage` added the column and filled it with the same rule. Sources belong to
Idea.

## Project chat

Every project has one conversation (`studio_projects.conversation_id`, started on first open by
`POST /api/studio/projects/:id/conversation`), shared by every stage. From `lg` up it is the side
column beside the tabs, sticky under the top bar at the viewport's height, with Discussion as its
second view (Chat | Discussion); under `lg` both are tabs. The column's header names the open
stage ("About Research").

Each message posted to a project conversation may carry `stage`, the stage the owner has open. The
API keeps it on the message as a `{type: "studio_stage", stage}` block, which the thread shows as a
small "About: Research" chip, and sends it as `stage` in the `producer.chat` payload; other
conversations ignore it. **Open in Chat** opens this same conversation on the Chat page rather than
starting a new one.

A turn in a project conversation also carries `studioProject` in its payload (the title, the
project's `localPath` and the skill of the selected stage, else the project's recipe), and its
job token gets the project's powers for that project only: any output with
`studio.add_artifact`, `studio.record_run`, `studio.finalize_artifact`, `studio.update_project`,
`studio.request_review`, `studio.get_review` and `studio.read_chat` (see
[mcp.md](mcp.md#project-chat-sessions)). The brief names the open stage and tells the session to
file its outputs under it, record the tools it ran and stop at each review gate until the owner
decides; it never schedules or publishes.

On a Mac whose owner set `chatShell`, such a turn also gets a shell in the project's folder
(`<cmRoot>/<localPath>`), with the Content Machine rules and the project's skill loaded. That is an
opt-in per Mac with real risk: commands run as the Mac's user. See the studio agent's README,
"Chat shell".

Messages can come from outside the web app too. `studio.post_message` posts as the token's user
with a `{type: "message_source", via, client}` block (`via` is `terminal` for `studio-agent chat`
or `mcp` for any other client), which the thread shows as a "Mac terminal" or "MCP" chip with the
client's label; with `runAgent: true` the studio agent answers it as usual. `studio-agent chat`
uses it to give the project's Chat a terminal on the Mac.

### Models, plans and hand-offs

The project chat is an orchestrator: the turn's producer session is the **lead**. For each owner
message it plans the work, hands steps to worker sessions on the right models, tracks and checks
them, passes review gates only as the owner said, and reports.

**Model choice.** The models are a registry in the contracts (`CHAT_MODELS`): Default (the Mac's
default model), Fable 5.2, Opus 5.5, Sonnet 5.5, Haiku 5.5 (the producer runtime) and Codex (a
second producer runtime, when the Mac has it). The owner picks one in two ways:

- the **menu** beside the chat box (remembered per project in the browser; a model whose runtime
  no online Mac reports is greyed out). The choice travels as `model` on the post, is kept on the
  message as a `{type: "chat_model", model}` block (shown as a chip) and is sent in the
  `producer.chat` payload. A producer model then runs the whole turn; Codex makes the default
  model lead and hand every working step to Codex;
- **words** in the message ("using Fable 5.2 write the script", "with Codex fix the scene", "ask
  Opus"). The studio agent finds the named models (`mentionedChatModels`) and the lead gives each
  such step that model.

A step the owner named no model for gets one from the Mac's routing table by its kind
(`DEFAULT_CHAT_ROUTING`, changed per Mac, see the studio agent's README):

| Kind | Default model |
|------|---------------|
| research, script, voice, render, review, other | Default |
| visuals, 3d | Fable 5.2 |
| code | Codex |

**The plan.** The lead writes a plan with `studio.set_plan`: a goal and up to 20 steps, each
`{id, title, stage, kind, model, dependsOn}`. It is stored on the project
(`studio_projects.plan`, migration 0032), every change publishes `studio.project.updated`, and the
web app draws it live in the chat panel (status, model chip, stage link) and as a "running:
<model>" marker on the stage map node a worker is busy on. A plan can change the pipeline (stages
skipped or added with `studio.set_stage`, the skill or recipe switched with
`studio.update_project`). Step statuses are `queued`, `running`, `waiting_review`, `done`,
`failed`, `skipped` and `cancelled`; the plan is `active` until every step has ended. The owner
can stop one step or the whole plan from the chat panel (`POST
/api/studio/projects/:id/plan/stop`): a queued step is cancelled at once, a running one is marked
`cancelRequested` and the studio agent stops its worker, and stopping the whole plan also cancels
the chat turn.

**A turn's limits and plans left behind.** A turn may run 3 hours (`CHAT_TURN_TIMEOUT_MS`); a
producer-model worker ends with the turn, a Codex step after 30 minutes. When a turn ends failed
(an error, a timeout or an interrupted agent) or cancelled while its plan is still `active`, the
API closes the plan (`closePlanOfJob`, from the `producer.chat` status hook): each `running` or
`waiting_review` step fails with the summary "Stopped: the chat turn ended (<reason>)", each
`queued` step is cancelled, and the plan takes the turn's status (`failed` or `cancelled`). The
project is published again (`studio.project.updated`) and an `event` message with a
`{type: "studio_plan_end", studioProjectId, jobId, status, unfinishedStepIds}` block tells the
conversation which steps were done and which were not. Reviews, runs and artifacts are not
touched. When the owner asks to continue, the next turn's lead reads the old plan with
`studio.get_plan`, keeps the `done` steps and carries on from the unfinished ones.

**Hand-offs.** The lead calls the studio agent's own `delegate` tool with steps and a
self-contained brief for each. Steps without unmet dependencies run in parallel (three at a time),
a step whose dependency did not finish is skipped. A producer-model step runs as a fresh session
with that model in the lead's folder and with the lead's tool rules, but with no Loomcast tools and
no `delegate`; a Codex step runs `codex exec` in the same folder (see the README for its flags).
For each step the tool records a run (`tool: "agent.delegate"`, its stage and `model`), moves the
plan step, and streams an activity line ("Fable 5.2 is working on: the script") to the chat. The
lead then checks the result, files each output with `studio.add_artifact` under its stage, with
the run and the model (an artifact of a run takes the run's model), retries a failed step once and
ends with a summary that links each stage (`?stage=`) and names the model that did each step. The
stage view shows the model on runs and outputs.

**Approval in chat.** Gates still stop the turn, except when the owner's single message explicitly
asked for the consecutive steps ("create the script and then the voice"). Then the lead asks for
the review and records the approval with `studio.approve_from_chat {stage, messageId, quote}`. The
server accepts it only for the owner's own message in this project's chat that started the turn,
and only when the message contains the quote (case and spacing ignored); the review is approved
by the message's author with the note "Approved in chat: <quote>", which the review card shows as
"Approved in chat" with the quote. Nothing schedules or publishes.

## Storyboards

A storyboard is a `data` artifact with the role `storyboard` (or `storyboard.<name>`) whose text is
JSON (`StudioStoryboardSchema` in `packages/contracts/src/studio/storyboard.ts`):

```json
{
  "version": 1,
  "title": "How a hole becomes a tunnel",
  "aspect": "9:16",
  "totalSeconds": 62,
  "beats": [
    {
      "id": "b1", "t0": 0, "t1": 4.5,
      "vo": "If you dig a hole sideways, you have a cave.",
      "caption": "A CAVE",
      "shot": "Shovel bites into a hillside",
      "camera": "Low angle, 24mm, slow push in",
      "environment": "Dusty hill at noon",
      "fx": "Dirt thud",
      "refImageArtifactId": "<an image artifact: a frame of the reference video>",
      "sketchImageArtifactId": "<an image artifact: our previs still>",
      "notes": "Optional"
    }
  ]
}
```

The app reads it leniently: unknown fields are ignored, text fields may be left out, `aspect`
defaults to `9:16` and `totalSeconds` to the end of the last beat. Each beat needs `id`, `t0` and
`t1` (`t1` not before `t0`), and there are 1 to 200 beats. Text that does not parse falls back to
the JSON tree. The stills are other image artifacts of the same project, loaded by id like any
image artifact; upload them first with `studio.add_artifact`.

The viewer draws a compact timeline (each beat as wide as it is long; a click brings its card into
view) and a grid of beat cards: the reference frame and our sketch side by side at the storyboard's
shape, the time range, the voiceover line, the on-screen text, the shot, camera, environment and
effects. The grid follows its container: one column on a phone, up to four in the large view, with
the cards of a row stretched to the tallest. A storyboard opens from the Outputs and Stage outputs cards
(with an "Open storyboard" button for the large view) and from a review card that lists it.

## Failures

| What happened | The run |
|---|---|
| No studio agent online, or none with a free `tool` slot | Waits as `queued` |
| No agent has `cm` | Waits as `queued`; no agent advertises `tool.run` |
| The agent rejects the payload | `failed`, with the reason |
| `cm` exits with 1 | `failed`, the tail of `cm`'s stderr as the message, not retryable |
| `cm` exits with 2 or 3 | `failed`: "cm does not support this" |
| The post needs a login | `failed` with `login_required`; run it on the Mac and record it |
| A rate limit, a network failure or a busy item | Retried as the same run (see [Automatic retries](#automatic-retries)) |
| A review's analysis is gone from its Mac | `failed` with `analysis_missing`; analyse again |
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
