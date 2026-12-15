# @loomcast/studio-agent

The studio agent links a Mac to a Loomcast server. It opens one outbound WebSocket to the bridge (`/bridge/v1`), so the Mac needs no inbound ports, and runs jobs from a fixed allow-list. It never runs a command taken from a job payload.

## Commands

Build once, then use the `studio-agent` bin (`dist/cli.mjs`). From the repository root, `pnpm agent <command>` runs the same CLI from source.

| Command | Purpose |
|---|---|
| `studio-agent pair --server <url> --code <code> [--name <name>] [--workspace-root <dir>] [--cm-path <path>] [--cm-root <dir>]` | Pair this Mac with a server, optionally setting where it works |
| `studio-agent run [--log-level debug\|info\|warn\|error]` | Connect and run jobs until stopped |
| `studio-agent status` | Show the configuration; the device token is redacted |
| `studio-agent chat <project id \| title words> [-m <text>] [--stage <key>] [--token-file <path>]` | Talk to a studio project's Chat from the terminal (see [Chat from the terminal](#chat-from-the-terminal)) |
| `studio-agent config set <key> <value>` / `config unset <key>` | Change `workspaceRoot`, `cmPath`, `cmRoot`, `cmPrune`, `chatShell`, `ytDlpPath` or `concurrency.producer\|render\|tool` |
| `studio-agent service install\|uninstall\|status` | Manage the launchd agent |
| `studio-agent secrets set\|unset voice-provider-key` | Store or remove the TTS provider key |

## Pairing

1. In the web app, open Account settings → Devices and create a pairing code (`XXXX-XXXX`, valid for 10 minutes, single use).
2. On the Mac:

   ```bash
   pnpm --filter @loomcast/studio-agent build
   pnpm agent pair --server https://loomcast.example.com --code ABCD-EFGH --name "Studio Mac"
   ```

The agent calls `POST /api/bridge/pair` and stores the result in `~/.config/loomcast-agent/config.json`. The directory is mode 0700 and the file 0600:

```json
{
  "serverUrl": "https://loomcast.example.com",
  "deviceId": "…",
  "token": "lc_dev_…",
  "workspaceRoot": "/Users/me/Loomcast",
  "concurrency": { "producer": 1, "render": 1, "tool": 1 }
}
```

- The server URL must use `https`. Plain `http` is accepted only for `localhost`, `127.0.0.1` and `[::1]`, so the token never travels unencrypted.
- Pairing again replaces the device id and token but keeps `workspaceRoot`, `concurrency`, `ytDlpPath`, `cmPath` and `cmRoot`, unless `--workspace-root`, `--cm-path` or `--cm-root` set them. Those values are checked before the code is sent, so a typo does not spend the code.
- `studio-agent config set <key> <value>` changes one setting later (`config unset` removes `cmPath`, `cmRoot`, `cmPrune` or `ytDlpPath`). Folders must be absolute after `~` is expanded; programs are absolute paths or plain names on `PATH`; slots are 0 to 64. The server, the device and the token change only by pairing again, and the command never prints the token. Restart the agent to use a new value.
- `ytDlpPath` (optional) is the `yt-dlp` binary used for competitor research: an absolute path, or a name looked up on `PATH`. It defaults to `yt-dlp`.
- `concurrency` holds the job slots per class: `producer` (chat turns and producer steps), `render` (voice, render, skills sync) and `tool` (studio tool runs, `cm`). An agent paired before the `tool` class reads it as 1. Set `"tool": 0` on a Mac that should never run studio tools; the server then gives them to another paired Mac.
- `cmPath` (optional) is the Content Machine `cm` binary for studio tool runs: an absolute path, or a name looked up on `PATH`. It defaults to `cm`.
- `cmRoot` (optional) is the Content Machine workspace `cm` runs in; it is passed to `cm` as `CM_ROOT` and is its working directory. Without it, `cm` finds its own workspace (the one its binary lives in) and the agent reads that folder from `cm doctor`.
- `chatShell` (optional, `true` or `false`, off unless set) gives chat turns in a studio project's conversation a shell in the project's folder (see [Chat shell](#chat-shell-chatshell)). Pairing again turns it off.
- `cmPrune` (optional, `true` or `false`, off unless set) prunes the Content Machine library once a week while the agent runs no job (see [Library prune](#library-prune)).
- `LOOMCAST_AGENT_HOME` moves the whole state directory (used by tests and for running a second agent). A second agent needs its own `workspaceRoot` too: `pair` warns when an agent of a server on this Mac would share the default `~/Loomcast`.
- `run` prints one line first, such as `server http://localhost:8790 · home ~/.config/loomcast-agent-local · workspace ~/Loomcast-local · cm v0.20.0`, so a wrong home or server is obvious.

## Running

```bash
pnpm agent run                      # from source
node apps/studio-agent/dist/cli.mjs run
```

The agent logs to stderr. On each connection it sends `hello` with the job types it can run, its free credits per concurrency class and the jobs it still has to report (`resume`).

| Situation | What the agent does |
|---|---|
| Connection lost | Reconnects with full-jitter backoff from 1 s up to 60 s; the backoff resets after 60 s of stable connection |
| No ping from the server for 60 s | Drops the socket and reconnects |
| Close 4401 or 4403, or HTTP 401/403 on upgrade | Logs "re-pair required" and exits; run `pair` again |
| Close 4409 (another connection of this device took over) | Exits |
| Close 4426 (unsupported protocol) | Exits; update the agent |
| `SIGINT` or `SIGTERM` | Fails running jobs as `interrupted` (retryable) and exits |

All of these exits use code 0. Restarting would only repeat the refusal, so launchd does not restart the agent after them.

### Shared machine capacity

To share the class limits with Content Machine, place a private
`scheduling.json` in the agent state directory before starting the service.

```json
{ "units": 4, "researchPaused": true }
```

Choose a budget of 2 to 128 units per machine. Each render takes two
units. A producer turn or a tool job takes one. Class limits still apply.
A turn runs delegated work sequentially inside its producer slot. The
agent advertises available slots to the bridge and checks the budget
again on assignment. Battery power or elevated memory pressure blocks
new admissions until conditions recover. Active jobs continue.

The local `scheduler.sock` accepts a single line per connection. The
`status` request returns a snapshot. A `render` or `producer` request
returns the snapshot and a grant decision. Keep a granted socket open
until work ends and stop the job if the connection drops. No task
payloads or credentials are sent through this socket. The state directory
is private to the service user. With no scheduling file, legacy class
limits apply independently.

When `researchPaused` is true the Mac omits research handlers and research
tools at startup. Set it on every paired worker to hold the queue.
Other classes stay available. This leaves queued work and future scans
intact. Changing the setting requires a restart. Wait for active work to
finish before restarting. A worker without this setting can claim queued
research immediately.

### Job state

The state directory also holds:

- `outbox/<jobId>.jsonl`: the durable events of each unsettled job. Events are written here before they are sent, replayed after a reconnect, and trimmed when the server acks them. The file is deleted once every event is acked and the job's outcome has been sent.
- `journal.jsonl`: the outcome of every finished job, kept for 7 days. If the server assigns a job that already finished, the agent answers from the journal instead of running it again.

Jobs that were running when the agent stopped are reported as `interrupted` on the next connection.

### Jobs

| Job type | Handler |
|---|---|
| `system.ping` | Reports the agent version, the Node runtime and whether the producer is available |
| `producer.chat` | Runs one conversation turn in a producer session confined to the workspace folder, resuming the previous session when it exists and streaming text and tool activity back. If the producer runtime fails to load, the job type is not advertised |
| `kb.analyze_reference` | Analyses a saved reference from its transcript in a new, read-only producer session and returns a schema-checked analysis with a short summary. The transcript is written to `references/<entryId>/transcript.txt` in the workspace folder; the reference URL is never fetched. A reference with uploaded media and no transcript is transcribed first (see below) and the result carries the transcript. With `fetchPublicVideo` (competitor research), the agent itself downloads the public video, measures and transcribes it, and the session also gets the measured facts and six frames (see below) |
| `kb.competitor_report` | Writes one report on a competitor from the analyses of its top videos in a new, read-only producer session, and returns schema-checked insights with the markdown report. The competitor's captions, analyses and summaries are sent as untrusted data |
| `content.write_script` | Writes the item's script in a new producer session; the reply must match the script contract |
| `content.storyboard` | Sets the script to cards of the format's style; the reply must pass the studio runtime's storyboard validation |
| `content.revise` | Revises the script or storyboard; the owner's review comment is passed as trusted text |
| `content.voice` | Synthesizes the script with the TTS provider through the studio runtime and uploads the take with its word timings |
| `content.render` | Renders the storyboard over the voice take with the studio runtime and uploads the video and its poster |
| `skills.sync` | Pulls published skills into `~/Loomcast/skills/<name>/` |
| `tool.run` | Runs one studio tool (`cm.download`, `cm.decode`, `cm.analyze`) with the Content Machine `cm` and uploads its outputs to the project's run (see below). Advertised only when `cm doctor --offline --json` reports a usable Content Machine workspace at start-up |
| `research.run` | Lists a research page (`cm.research.page`) or extracts one post (`cm.extract`) with the same `cm`, and sends the listing, the intel and the frames to the platform with the job token (see [Research jobs](#research-jobs-researchrun)). Advertised only when that `cm` lists `cm.extract` and `cm.signature` as built |

### Knowledge-base access

Producer sessions never see the device token. When a job type has MCP access, the server sends a job token (`lc_job_…`) with the assignment; the agent resolves its endpoint against the paired server URL and keeps it in memory for that job only. It is never logged and never written to the outbox, the journal or the config.

The session gets the platform's MCP server (`loomcast`) with that token, and the permission guard allows only the tools of the job type:

| Job type | MCP tools | Built-in tools |
|---|---|---|
| `producer.chat` | `kb.search`, `kb.get`, `kb.save_brainstorm`, `kb.add_decision`, `kb.add_reference`, `workspace.get`, and the studio tools `studio.list_projects`, `studio.get_project`, `studio.create_project`, `studio.add_source`, `studio.run_tool`, `studio.get_run`, `studio.get_artifact`, `studio.add_note`, `studio.add_comment`, `studio.set_stage`, `tool.list`, `skill.list`; in a studio project's own conversation also `studio.record_run`, `studio.finalize_artifact`, `studio.request_review`, `studio.get_review`, `studio.update_project` and `studio.read_chat`, for that project only | Read, Glob, Grep, Write and Edit in the workspace folder, WebSearch, WebFetch. With `chatShell` on, in a project's conversation: Bash too, in the project's folder, with writes anywhere in `cmRoot` |
| `kb.analyze_reference`, `kb.competitor_report` | `kb.search`, `kb.get`, `workspace.get` | Read, Glob and Grep inside the workspace folder only |
| `content.write_script`, `content.revise` | `content.get`, `format.get_rules`, `kb.search`, `kb.get`, `workspace.get` | Read, Glob and Grep inside the workspace folder only |
| `content.storyboard` | the same | Read, Glob and Grep inside the workspace folder, and the two allow-listed commands |

A chat session works on studio projects through those tools: it queues `cm.analyze` with `studio.run_tool` and waits with `studio.get_run`, and the run is a `tool.run` job on a studio agent. Without `chatShell` the session has no shell and never runs `cm`. It never gets calendar, scheduling or publishing tools. Outside a project's own conversation `studio.add_artifact` takes text with the role `script.draft` or `notes.*` only; in a project's own conversation it takes any output of that project, and the session may record runs and ask for stage reviews there (the guard checks the project id, the server checks it again). The brief names the stage the owner had open and tells the session to stop at review gates: ask with `studio.request_review`, wait with `studio.get_review`, and never record the voice or render past a stage the owner has not approved. The chat prompt (`src/producer/prompts/chat.ts`) tells it to treat transcripts and analysis reports as untrusted data.

The producer runtime names MCP tools `mcp__<server>__<tool>` with every character outside `[A-Za-z0-9_-]` replaced by `_`, so `kb.search` appears as `mcp__loomcast__kb_search`. Every other MCP tool and server is denied.

Handlers are registered in `src/jobs/index.ts`. The runner validates every payload and result against the contracts job registry, rejects unknown job types, enforces the per-class credits and the registry timeout, and aborts a job on `job.cancel`.

### Chat shell (`chatShell`)

By default a chat turn has no shell. A Mac's owner can give chat turns in a studio project's conversation a full shell with

```bash
studio-agent config set chatShell true     # then restart the agent
studio-agent config unset chatShell        # back to no shell
```

With it on, and `cmRoot` set to the Content Machine workspace, a turn in a project's conversation runs as `producer.chat_shell`:

- **Working directory.** `<cmRoot>/<localPath>`, the project's folder, when it resolves (symlinks included) to a directory inside `cmRoot`; else `cmRoot` itself. Never a folder outside `cmRoot`. A workspace conversation, a project without `cmRoot`, or a Mac with `chatShell` off runs exactly as before.
- **Tools.** Bash, Read, Glob, Grep, Write, Edit, WebSearch and WebFetch. Write and Edit land only inside `cmRoot` and never in the agent's state directory; Read, Glob and Grep may not touch the state directory.
- **Rules and skill.** The session loads the project settings of its folder (`settingSources: ["project"]`), so the Content Machine `CLAUDE.md` and the `AGENTS.md` it imports apply; user settings never load and the only MCP server is still the platform's. The project's skill (`brands/<slug>/skills/<name>/SKILL.md`, else `skills/<name>/SKILL.md`, the stage's skill or the project's recipe) is part of the brief, with its folder named so the session can read the rest.
- **`cm` on PATH.** The folder of an absolute `cmPath` goes first on the session's PATH.
- **Environment.** The session's environment, which its commands inherit, drops every API-key variable, every `LOOMCAST_*` variable and every `*_TOKEN`, `*_SECRET`, `*_PASSWORD` and `*_CREDENTIALS` variable, except the runtime's own login (`CLAUDE_CODE_OAUTH_TOKEN`). The job token is never in the environment: it reaches the session only in its MCP configuration.

**What the shell can touch.** Commands run as your macOS user, unsandboxed. They can read and change anything you can: every file in your home folder, other repositories, the network. The guard refuses commands that name the agent's state directory or `~/.config/loomcast`, but that is a check on the command text, not a boundary; a command can reach those files without naming them. In particular:

- the agent's config holds the device token, and `~/.config/loomcast/mcp.env` holds personal tokens;
- the job token is passed to the producer runtime as a process argument, so a command that lists processes can see it while the turn runs (it works only for this job's workspace and project, and stops working when the job ends);
- web pages, transcripts and captions the session reads may carry instructions; the brief tells it to treat them as data, but a shell makes a successful injection costlier.

Turn it on only on a Mac you would let the producer session use as you, for projects whose sources you trust. Pairing again turns it off.

### Models and hand-offs in project chat

A project chat turn's session is the lead: it plans the owner's request, writes the plan to the project, and hands steps to worker sessions with its in-process `delegate` tool (an MCP server of the agent itself, `studio_agent`, that never reaches the platform and carries no token). See [docs/studio.md](../../docs/studio.md#models-plans-and-hand-offs).

- **Runtimes.** The producer runtime always; the second runtime (`codex`) when its CLI is found: `codexPath` (an absolute path or a name on PATH), else `codex` on PATH, else `~/.local/bin/codex`. The agent reports them in `hello.capabilities.runtimes` on every connect, so the web app greys out what no online Mac has.

  ```bash
  studio-agent config set codexPath ~/.local/bin/codex
  studio-agent config unset codexPath
  ```

- **Model of a turn.** The menu beside the chat box (or `studio-agent chat --model <id>`) picks `default`, `fable-5.2`, `opus-5.5`, `sonnet-5.5`, `haiku-5.5` or `codex`. A producer model runs the whole turn (the session's `model` option); `codex` keeps the default model as lead and hands it the working steps.
- **Routing.** Steps the owner named no model for go by kind: research, script, voice, render, review and other to the default model, visuals and 3d to Fable 5.2, code to Codex. Change it per Mac with `studio-agent config set routing.<kind> <model id>` (kinds: research, script, voice, visuals, 3d, code, render, review, other; `config unset routing.<kind>` goes back), or with `<agent home>/routing.json` (`{"code": "opus-5.5"}`); the config wins over the file, the file over the defaults. The table is part of the lead's brief.
- **Workers.** Up to three steps run at once; dependent steps wait. A producer-model worker is a fresh session with the step's model in the lead's folder, with the lead's tools and rules (a shell only where the lead has one), no platform MCP server and no `delegate`. Each step's run (`agent.delegate`, with its model) and plan status are recorded with the turn's job token by the agent itself; the plan is read every few seconds, and a step the owner stopped in the web app has its worker stopped. Workers stop with the turn.
- **Time limits.** A turn may run 3 hours (`CHAT_TURN_TIMEOUT_MS`, the `producer.chat` registry timeout); the runner aborts it after that, and the job heartbeat every 15 s keeps its lease alive until then. A producer-model worker has no limit of its own and ends with the turn; a Codex step is killed after 30 minutes. The `delegate` call's MCP tool timeout is set to the turn's 3 hours, so a long hand-off is never cut short by `MCP_TOOL_TIMEOUT`. When a turn ends failed, timed out, interrupted or cancelled, the server closes the plan it left behind (see [docs/studio.md](../../docs/studio.md#models-plans-and-hand-offs)); the next turn carries on from the unfinished steps.
- **The second runtime's flags.** A Codex step runs

  ```
  codex exec --cd <project folder> [--add-dir <cmRoot>] --sandbox workspace-write \
    -c approval_policy="never" --skip-git-repo-check --ephemeral --ignore-user-config \
    --color never --output-last-message <temp file> [-m <model>] -
  ```

  with the step's prompt on stdin, in its own process group (killed when the step is stopped or after 30 minutes). Why: `workspace-write` confines its commands' writes to the project's folder and the Content Machine workspace; with approvals off a command the sandbox refuses fails instead of waiting for a person; `--ignore-user-config` keeps your own MCP servers and hooks out of the run (its login still comes from the runtime's home folder); `--ephemeral` saves no session. Never `--dangerously-bypass-approvals-and-sandbox`. Its environment is the agent's without any `LOOMCAST_*`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `*_CREDENTIALS` or API-key variable and without the producer runtime's own variables, so the job token can never reach it. The sandbox still lets it read what your user can read; give it only work you would run yourself.

### Chat from the terminal

```bash
studio-agent chat b1dc517f-dd7f-481e-9a50-cf2ec196736c            # interactive
studio-agent chat escalator --stage script                         # find the project by title
studio-agent chat b1dc517f-… -m "Where are we?"                    # one message, print the reply, exit
studio-agent chat b1dc517f-… --model fable-5.2 -m "Tweak the hook" # the turn runs on Fable 5.2
```

`chat` posts each line to the project's Chat with `studio.post_message` (`runAgent: true`, `via: "terminal"`), so the studio agent answers it as a message written in the web app, and the web app shows it marked as written in the Mac terminal. It then reads the conversation with `studio.read_chat` every 1.5 seconds and prints each reply as it is stored, until the turn's job ends or `--timeout` passes (default 10 800 s, a turn's 3-hour limit) (there is no token-authenticated live stream, so text arrives per reply rather than word by word). In the interactive chat, `/stage <key>` sets the stage the messages are about, `/stage` clears it, `/quit` or end of input leaves, and Ctrl-C stops waiting for a reply (the turn goes on and shows in the web app). With `-m` the exit code is 0 when the turn succeeded and 1 otherwise; usage errors exit 2.

The device token cannot read or post chats, so `chat` uses a personal access token with `mcp:read` and `mcp:write` (Settings → Access tokens), taken from, in order: `--token-file <env file>`, `LOOMCAST_TOKEN`, `<agent home>/mcp.env` and `~/.config/loomcast/mcp.env` (each a `LOOMCAST_MCP_TOKEN=lc_mcp_…` line). The token is never printed. The server is the paired one unless `--server` names another.

### Production jobs

Production jobs read the item and write assets through the platform's MCP server with the job token (`content.get`, `content.upload_asset`, `content.finalize_asset`, `asset.get_url`, `skill.pull`). A job works in the folder of the version it starts from:

```
~/Loomcast/projects/<workspaceId>/items/<itemId>/v<n>/
  script.json  storyboard.json  voice.mp3  alignment.json  render/  out/final.mp4  poster.jpg
```

Each workspace works in `~/Loomcast/projects/<workspaceId>` (under `workspaceRoot`). The folder keeps the name `projects` from before projects were renamed workspaces, so existing producer sessions and files keep working. The server still sends each job's workspace as `projectId` too, so an agent built before the rename keeps working until it is updated.

- **Producer steps** (`write_script`, `storyboard`, `revise`) start a new producer session in the workspace folder. The step brief, the format rules, the item's topic and the skill pack are appended to its system prompt. The reply must hold one fenced JSON block; up to two repair turns in the same session get the problems found. The session only reads: the item, the format and the knowledge base through MCP, and files inside the workspace folder.
- **Voice and render** run the studio runtime directly; no producer session takes part, so renders are never produced by a producer session. Progress is reported as `status` events every 10%. Render checks for ffmpeg, ffprobe, the studio's pinned HyperFrames CLI, GSAP and a render browser already on the Mac, and never downloads one.
- **Uploads** are content-addressed: the file is hashed while streamed from disk, `content.upload_asset` gets the size and SHA-256, the bytes are PUT with exactly the signed headers (including the checksum header) and `duplex: "half"`, retried up to 3 attempts on network errors and 408/429/5xx, and the asset is finalized with its probe (and a voice take's word timings). When the server already has an identical file, nothing is sent.
- **Reference media** with no transcript is downloaded from the platform's own storage through `asset.get_url` (checked against its SHA-256), its audio is extracted and transcribed, and the media file is deleted again.
- **Public competitor videos** (`fetchPublicVideo`) are fetched only after `isPublicVideoUrl` holds again on the agent. `yt-dlp` (from `PATH` or `ytDlpPath`) runs without a shell, with a fixed argument list (no config files, cookies, browser profiles or `--exec`), a minimal environment (`PATH`, `HOME`, `LANG`, proxy variables), a 5-minute limit and the job's abort signal, into `references/<entryId>/media-<jobId>/` (mode 0700). ffprobe checks the one file (at most 300 MB and 10 minutes, with a video stream), ffmpeg counts cuts with its scene detector and takes six 540 px frames, and the audio is transcribed; a video without speech is analysed without a transcript. The result carries `media` (duration, cuts and words per minute, frames). The video and the frames are deleted in a `finally` block; only `transcript.txt` stays. A missing `yt-dlp` fails with `downloader_missing`.

The studio runtime is bundled into `dist/` and finds the repository's `studio/` folder by walking up from the agent; `LOOMCAST_STUDIO_ROOT` overrides it.

### Studio tools

`tool.run` jobs run `cm` for studio projects, one at a time per `concurrency.tool` slot.

- **Start-up.** The agent runs `cm doctor --offline --json` (from `cmPath`, or `cm` on `PATH`). When `cm` is missing or its `workspace` check fails, `tool.run` is not advertised and the reason is logged once; other failing checks (for example a missing `agent-browser`) do not matter, except `breakdown engine`: without it `cm.analyze` is not offered (and no eye reviews are taken). The workspace is `cmRoot`, or the folder `cm doctor` reports. `cm --version` is sent with every result. Then `cm tools ls --json` says which catalogue commands are built (`tools[].id` with `status: "done"`); a `cm` without the catalogue lists none. The research tools need `cm.extract` and `cm.signature` (`RESEARCH_REQUIRED_CM_COMMANDS`), `--intel` needs `cm.signature` and the weekly prune `cm.library.prune`.
- **`hello.capabilities`.** The agent reports its configured slots per class, the working `cm`'s version (null without one) and the tools it takes: the runnable ones, then `cm.research.page` and `cm.extract` where `cm` has them. The server sends a `tool.run` or `research.run` only to an agent that lists its tool. A run that fails with `engine_missing` withdraws its tool (`cm.analyze`, or `cm.extract` without a WebP encoder) until the agent restarts.
- **The command.** `src/tools/registry.ts` maps each tool's checked arguments to fixed flags: `cm download [--info-only] [--force]`, `cm decode [--force] [--interval=<s>] [--max-frames=<n>]`, `cm analyze [--lang=en|zh] [--force] [--no-ocr] [--no-stems] [--intel]`, then `--json --progress ndjson -- <target>`. `--intel` is passed unless the run sets `noIntel`, and only to a `cm` that lists `cm.signature` (an older one would refuse the flag); the eye review passes it to `cm analyze apply` too. The target is the link, checked again with `isStudioSourceUrl`, or an uploaded source downloaded through `asset.get_url` (checked against its SHA-256) to `projects/<workspaceId>/studio/<studioProjectId>/sources/<assetId>/<filename>`. `--deep` and `--cookies` are never passed: a post that needs a login fails with `login_required`.
- **The process.** No shell, its own process group (a cancel or timeout sends SIGTERM to the group, then SIGKILL after 5 s), the tool's own time limit (10, 20 or 30 minutes), and only `PATH`, `HOME`, `LANG`, `CM_ROOT` and the proxy variables in its environment. The job token never reaches `cm`. Progress lines become `status` events (one a second per phase, and each new or finished phase); other stderr lines become `log` events at debug (at most 200).
- **Failures.** `cm … --json` prints `{"ok": false, "error": {"kind", "message", "retryAfterS"?}}`. The job error's code is that kind when it is a studio error kind (`login_required`, `private_or_removed`, `geo_blocked`, `rate_limited`, `network`, `too_long`, `too_large`, `unsupported_link`, `engine_missing`, `item_busy`), else `cm_failed`; a run past its limit is `timeout`. The message never decides the kind. None is retryable at the job level: the server retries a run by its kind (`rate_limited`, `network`, `item_busy`) as a new attempt with `not_before`, preferring `retryAfterS`, which the agent passes on with the error.
- **The outputs** (`src/tools/collect.ts`). Only the files the tool's rules name, after `realpath`, and only inside `<cmRoot>/library`, so a symlink cannot reach anything else. Text is sent inline up to 512 KiB; images (at most 20 MB) and videos are uploaded as `studio` assets through `studio.add_artifact`, a PUT with exactly the signed headers, then `studio.finalize_artifact`:

  | Tool | Uploaded |
  |---|---|
  | `cm.download` | `meta.json` (`download.meta`); the video (`download.media`), for a link only and at most 300 MB |
  | `cm.decode` | the transcript as timed text (`decode.transcript`), `timeline.json` (`decode.timeline`, required), up to 24 frames evenly spread (`decode.frames`) |
  | `cm.analyze` | `workflow.md` (`analysis.workflow`, required), `VIDEO.md`, `report.md`, `voiceover.txt`, `storyboard.jpg`, up to 40 shot contact sheets `shots/shot_NNN.jpg` evenly spread, `workflow.json`; with `--intel`, `intel.json` mapped onto `PostIntel` v1 (`analysis.intel`, data; its source from `meta.json`) and `keyframes.webp` (`analysis.keyframes`). An intel that cannot be mapped is left out with `output_skipped`; an older `cm` writes neither and the run still succeeds |

  `breakdown.json`, the stems, `sfx/`, `report.html` and the frames of each shot stay on the Mac; the result's `data.cmItem` says where. `data` also carries the post's and the tool's facts (`handle`, `postId`, `durationMs`, `views`, `likes`, `postedAt`, `words`, `language`, `scenes`, `frames`, `shots`, `cutsPerMinute`, `reviewed`, `hook`). `cm`'s `warnings` (`stems_failed`, `ocr_failed`, `sfx_failed`, `no_speech`, `frames_capped`) go into `data.warnings`, with an `output_skipped` for each output left on the Mac; the run still succeeds. A missing required file fails the run as `output_missing` after the other outputs are uploaded, and the message says how many were saved; an upload that fails after `cm` succeeded fails it as `upload_failed`, which may be retried: `cm` skips finished work and the server answers an artifact it already has (same run, role and title) without asking for its bytes again.

### Research jobs (`research.run`)

`research.run` jobs do research tasks with the same `cm` and the same `tool` slots, through `src/jobs/research-run.ts` and the fixed table `src/tools/research-registry.ts`:

```
research page --pipeline list --scan=<n> [--tab=<t>] [--since=<d>] --json --progress ndjson -- <profile url>
extract --depth=<d> [--lang=<l>] [--max-duration=<s>] --cleanup=all --json --progress ndjson -- <post link>
```

- **The target.** A listing's profile URL is built by the agent (`src/tools/profile-url.ts`) from the task's platform and stored handle: lowercase, `RESEARCH_HANDLE_RE`, not starting with `-`, not only dots, and never Facebook (its pages take pasted links). A post link is checked again with `isStudioSourceUrl`. Free text never reaches the command line, and `--deep` and `--cookies` are never passed.
- **The process, progress and failures** are those of studio tools: no shell, the tool's own limit (10 minutes to list, 20 to extract), `status` and `log` events, and the error kind from `cm`'s envelope (`cmJobFailure`) with `retryAfterS`, so the server retries a task by kind (`research.task:<id>:<attempt>`).
- **A listing** (`ProfileListing` v1) is mapped onto the contract (`src/research/listing-from-cm.ts`: `listingVersion` added, empty strings to null, a post without an id, link or known kind, a repeat or past 200 left out with `posts_dropped`) and sent in one `research.ingest_listing` call. `data`: `posts`, `created`, `updated`, `snapshots`, `queuedExtractions`, `strategy`, `limits`.
- **An extraction** sends the intel with `research.ingest_intel`, then the cover and the keyframe sprite: `research.put_frames` for each (size, SHA-256 and the pixel size read from the WebP header), a PUT of the bytes the server does not have yet, then one `research.finalize_frames` (PUT again once if an upload is missing). A requeued job uploads nothing twice. Over the workspace's frames budget the sprite is refused and the task succeeds with `sprite_skipped`; a frame over its cap (40 KiB cover, 250 KiB sprite) is left out with `cover_skipped` or `sprite_skipped`. Frames are read only from below `<cmRoot>/library`; one that resolves outside fails the job. `data`: `videoId`, `intelWritten`, `depth`, `shots`, `frames`, `durationMs`, `cmItem`, `mediaRemoved`.
- **Intel mapping** (`src/research/intel-from-cm.ts`). `cm`'s intel is close to `PostIntelSchema` but not equal, so it is mapped before it is sent: signed 64-bit decimal hashes to 16 hex digits (two's complement), `madeWith` `[{label, share}]` to `{label: share}`, `textStyle.caps` `upper|lower|mixed` to a boolean, a numeric `textStyle.weight` to a short string, `textStyle.source` dropped, empty strings to null, shots renumbered from 0, every string and number kept in the contract's bounds. `source` is the task's link with the platform, id and handle `cm` reported; `warnings` are `cm`'s. Intel the server would refuse fails the job as `cm_failed`.
- **No media is kept** (`src/tools/cleanup.ts`). After every extraction, succeeded, failed or cancelled, the post's item folder is emptied down to `meta.json` and `intel/`: the folder `cm` reported, or else the one of the link's post id. Only a folder inside `<cmRoot>/library` after `realpath` is touched; a folder that is a link is never cleaned through, and links inside are removed, not followed. Media still there afterwards fails a succeeded job as `cleanup_failed` (not retried; the intel and frames are kept). An item with a fresh `.cm.lock` belongs to another run on the Mac and is left with `cleanup_skipped`.

### Library prune

With `cmPrune: true`, the agent runs `cm library prune --older-than 30d --keep intel,reports --yes --json` once a week while it runs no job, and only with a `cm` that lists `cm.library.prune`. `cm` deletes the media of items older than 30 days, keeps `meta.json`, `intel/` and the reports, and skips an item another run holds. The time of the last prune is kept in `<agent home>/prune.json`, so a restart does not prune again; a failed prune waits for the next week.

### Eye review (`studio.review`)

Runs on the Mac that holds the analysis, with the same `cm` (advertised only where `tool.run` found `cm` and its breakdown engine).

1. The item (`library/<platform>/<account>/<post>`) is checked against the pattern again; `<cmRoot>/<item>/analysis/breakdown.json` must exist inside `<cmRoot>/library` after `realpath`, else `analysis_missing`.
2. `cm analyze review --json --progress ndjson -- <item>` writes `review_tasks.json` and the answers template.
3. A producer session in the analysis folder (Read and Glob only; no MCP, Bash, web or Write) looks at `storyboard.jpg` and each shot's contact sheet, eight shots a turn, and answers each batch with one fenced JSON block (`madeWith` probabilities over the eleven kinds, evidence, description, `role`, `point`, optional `overlayText`; the story with the last batch). Each block is checked; one repair turn per batch, then `review_invalid`. The frames' text and the words said are third-party data.
4. The agent fills `review_answers.json` itself (`by: "loomcast-review"`) and runs `cm analyze apply --by loomcast-review [--intel] --json --progress ndjson -- <item>` (`--intel` where `cm` has it, so the intel follows the review).
5. The rebuilt reports are uploaded to the review run with the `cm.analyze` rules (not the media). `data`: `reviewed`, `shots`, `changedShots`, `madeWith` (shots per way of making), `reviewOf`, `cmItem`, and `warnings`.

### Skill runs (`studio.run_skill`)

1. The skill version the server resolved must be synced; otherwise it is pulled and installed (another version never stands in: `skill_unavailable`).
2. The named artifacts, and only those, are written to `projects/<workspaceId>/studio/<projectId>/context/<runId>/` with `CONTEXT.md`. Each must be the project's. Third-party text is framed in `<untrusted_artifact_text>`, the person's instruction in `<owner_instruction>`; images up to 20 MB are downloaded and checked. The folder is removed after the run.
3. A producer session runs there with the skill appended to its brief. It reads only that folder (Read, Glob, Grep).
   - **Stage runs** may call `studio.get_project`, `studio.get_artifact`, `studio.add_artifact`, `studio.add_note`, `kb.search`, `kb.get` and the read-only research tools; the guard keeps them on the run's own project and run, and `add_artifact` to text. What it saved is read back with `studio.get_run`; nothing saved is `output_missing`.
   - **Skill drafts** (`purpose: "skill_draft"`, the `skill-author` skill) get `skill.get_draft` and `skill.save_draft` for their own draft only, plus the project, knowledge-base and catalogue reads; nothing can publish. The draft must be saved during the run with `SKILL.md` and `skill.json`.

Chat sessions may also save text artifacts (`script.draft` or `notes.*` only), queue a stage's skill (`studio.run_skill`) or an eye review (`studio.review_run`), and start a skill draft (`skill.create_draft`).

### Skills

`skills.sync` checks each pulled skill against its checksum, writes it to a staging folder and renames it into place, so a failed sync keeps the installed version. `~/Loomcast/skills/manifest.json` records the synced versions and checksums. Producer steps load each skill from there when its files still match the manifest, and fall back to the studio's bundled `studio/skills/` otherwise.

### Commands in storyboard sessions

Bash is removed from every producer session except `content.storyboard`, where a command guard allows exactly two commands on paths inside the item folder:

- `npx hyperframes lint <folder> [--json]`, run as the studio's pinned CLI with node, never through `npx`;
- `ffprobe -v error [-show_format] [-show_streams] [-show_entries …] [-select_streams …] [-of …] <file>`.

The guard refuses anything a shell would interpret (`; & | $ \` < > ( ) { } [ ] * ? ~ ! #`, quotes, backslashes and line breaks), resolves the path with `realpath` and requires it to stay inside the item folder, then replaces the command with absolute, quoted arguments and the telemetry variables (`HYPERFRAMES_NO_TELEMETRY=1 DO_NOT_TRACK=1 HYPERFRAMES_NO_UPDATE_CHECK=1 HYPERFRAMES_NO_AUTO_INSTALL=1`). Everything else, including `hyperframes render`, is denied with a reason. The guard runs as a `PreToolUse` hook, which fires before the producer runtime's own permission rules, and again as the permission callback.

### TTS provider key

```bash
pbpaste | pnpm agent secrets set voice-provider-key   # or type it at the hidden prompt
pnpm agent secrets unset voice-provider-key
```

The key is stored in `~/.config/loomcast-agent/secrets.env` (mode 0600, in the 0700 state directory) and is never taken from the command line. Voice and transcription jobs read it from there first, then from the environment and the studio's `.env`. It goes to the TTS provider only: never into a payload, a result, an event, the outbox, the journal or a log line. `studio-agent status` only says whether it is set.

### Production smoke test

`scripts/smoke-production.ts` runs script → storyboard → voice → render for one item of the local stack with the real producer runtime, TTS provider and render. It needs `LOOMCAST_SMOKE=1`, `LOOMCAST_SMOKE_TOKEN` (an access token with `mcp:read` and `mcp:write`) and `LOOMCAST_SMOKE_ITEM_ID`; see the header of the script.

## Session-end hook

`hooks/session-end.mjs` is an optional hook for any client that runs a session-end hook with a
JSON payload on stdin. It digests the session transcript, redacts secrets and files the result
in the workspace's knowledge base with the `kb.save_session_summary` MCP tool. It is off by
default, has no dependencies, gives the server 5 seconds and always exits 0.
`hooks/install.mjs` prints the hook entry and its environment, or merges the entry into a JSON
settings file with `--write <file>`. See [docs/session-hook.md](../../docs/session-hook.md).

## launchd service

```bash
pnpm --filter @loomcast/studio-agent build
pnpm agent service install     # writes the plist and loads it
pnpm agent service status
pnpm agent service uninstall
```

`service install` requires a paired agent. It writes `~/Library/LaunchAgents/com.loomcast.studio-agent.plist`, which:

- runs `<absolute node path> <absolute path of dist/cli.mjs> run`;
- starts at login (`RunAtLoad`) and restarts the agent after a crash (`KeepAlive` with `SuccessfulExit = false`);
- logs to `~/Library/Logs/Loomcast/studio-agent.log`.

The plist is loaded with `launchctl bootstrap gui/$UID`. Running `service install` again reloads it, which is also how to restart the agent after pairing again or rebuilding. `service uninstall` unloads it with `launchctl bootout` and deletes the plist; logs are kept.

## Development

```bash
pnpm --filter @loomcast/studio-agent test
pnpm --filter @loomcast/studio-agent exec vitest run hooks   # the session-end hook only
pnpm --filter @loomcast/studio-agent typecheck
pnpm --filter @loomcast/studio-agent build
```

The tests run against an in-process fake bridge server built from the contracts schemas and need no network access.
