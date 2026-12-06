# Bridge protocol

The bridge connects the API to the studio agent, the daemon that runs jobs on a workstation.
The agent opens one outbound WebSocket to the API, so the workstation needs no inbound ports.
Everything below is version 1 of the protocol. The schemas live in
`packages/contracts/src/bridge/`, `src/jobs/` and `src/api/devices.ts`; the server side is
`apps/api/src/modules/bridge/` and `src/modules/jobs/`, and the agent side is
`apps/studio-agent/src/`.

| | |
|---|---|
| Endpoint | `GET /bridge/v1`, upgraded to a WebSocket, on the API's own port |
| Version | `PROTOCOL_VERSION = 1`, sent as `v` in every envelope and as `protocol` in `hello` |
| Frames | JSON text frames only, at most 1 MiB (`BRIDGE_LIMITS.maxPayloadBytes`); no compression |
| Auth | `Authorization: Bearer lc_dev_…` on the upgrade request |

The hub runs only when the API is served by `startServer` (it attaches to the Node HTTP
server's `upgrade` event), never under `app.request()`. In development the Vite dev server
proxies `/bridge` with WebSocket support, so an agent paired with `http://localhost:5173`
reaches the API on port 8790. Behind a reverse proxy, forward the `Upgrade` and `Connection`
headers and keep the read timeout above 20 seconds (the ping interval).

## Pairing

A device is paired once, with a single-use code from the web app.

```text
 Browser (Account settings)         API                              Studio agent
   │ POST /api/devices/pairing-codes  │                                    │
   │ ───────────────────────────────► │ store sha256 of the code,          │
   │ ◄─────────────────────────────── │ expires in 10 minutes              │
   │ 201 {code: "ABCD-EFGH",          │                                    │
   │      expiresAt}                  │                                    │
   │                                  │   POST /api/bridge/pair            │
   │                                  │   {code, name, platform,           │
   │                                  │    agentVersion}                   │
   │                                  │ ◄───────────────────────────────── │
   │                                  │ mark the code used, create the     │
   │                                  │ device and an lc_dev_ token        │
   │                                  │ ─────────────────────────────────► │
   │                                  │   201 {deviceId, token}            │ write config.json (0600)
```

- **Codes** look like `XXXX-XXXX` (40 bits of entropy), last 10 minutes and work once. Only
  their hash is stored. Each signed-in user may create 10 codes a minute.
- **`POST /api/bridge/pair`** needs no session. It is limited to 10 attempts a minute per client
  address, must be sent as `application/json`, and is refused (`403`) when it carries an
  `Origin` other than the app's, because only a web page would send one.
- **The device token** is `lc_dev_` followed by a random secret. It is returned once, with
  `Cache-Control: no-store`; the server keeps only its hash, with kind `device` and scope
  `bridge`.
- **The agent** stores `{serverUrl, deviceId, token, workspaceRoot, concurrency}` in
  `~/.config/loomcast-agent/config.json` (directory 0700, file 0600). It accepts plain `http`
  only for `localhost`, `127.0.0.1` and `[::1]`.

Pairing publishes no live event. The device appears online in the web app when it connects.

## Connecting

The upgrade request is authenticated before the WebSocket is accepted; a refused request gets a
plain HTTP status and no socket.

| Check | Refusal |
|---|---|
| The request carries an `Origin` header (only browsers send one), which blocks cross-site WebSocket hijacking | `403` |
| No bearer token, an unknown or revoked token, a token without the `bridge` scope, or no device for the token | `401` |
| The device is revoked | `403` |
| The server is shutting down | `503` |

After the upgrade the agent must send `hello` first. The server answers `hello.ok` and sends
nothing else before it.

```text
 Studio agent                                     API (bridge hub)
   │ GET /bridge/v1  Authorization: Bearer lc_dev_…  │
   │ ──────────────────────────────────────────────► │ verify the token and device
   │ ◄────────────────────────────────────────────── │ 101 Switching Protocols
   │ hello {protocol: 1, agentVersion, platform,     │
   │        jobTypes, credits, resume, capabilities?}│
   │ ──────────────────────────────────────────────► │ settle the resume list,
   │                                                 │ record the device online,
   │                                                 │ publish device.status online
   │ ◄────────────────────────────────────────────── │ hello.ok {deviceId, serverTime,
   │                                                 │   heartbeatMs, leaseMs, limits}
   │ ◄────────────────────────────────────────────── │ job.cancel for resumed jobs it must stop
   │ ◄────────────────────────────────────────────── │ job.assign … (dispatch round)
```

- **One connection per device.** A newer connection supersedes the older one, which is closed
  with `4409`. The new connection's `hello` waits until the old one has handled every message it
  received.
- **Revocation.** Revoking a device in Account settings closes its live socket with `4403` and
  revokes its token.
- **Presence.** A device is online from its `hello` until its socket closes. Both changes are
  published as the `device.status` live event and stored as `devices.last_seen_at`.

## Envelope

Every frame is one JSON object:

```ts
{
  v: 1,               // protocol version
  id: string,         // ULID of this message
  type: string,       // message type, 1 to 64 characters
  ts: string,         // ISO 8601 timestamp
  ref?: string,       // ULID of the message being answered, when there is one
  payload: object,
}
```

`encode(draft)` in the contracts stamps `v`, a new `id` and `ts`, validates the message and
refuses one over the size limit, so a sender never makes the other side close the socket.
`parseAgentMessage` and `parseServerMessage` validate incoming frames.

## Messages from the agent

| Type | Payload | Notes |
|---|---|---|
| `hello` | `{protocol: 1, agentVersion, platform, jobTypes: JobType[], credits: {producer, render, tool}, resume: [{jobId, lastAckedSeq}], capabilities?}` | First message on every connection. At most 64 job types and 256 resume entries. `capabilities` is described below |
| `job.accept` | `{jobId}` | Starts an assigned job |
| `job.reject` | `{jobId, reason?}` | Declines an assigned job (see below) |
| `job.event` | `{jobId, seq, kind, data}` | Durable: stored once per `(jobId, seq)` and acked |
| `job.stream` | `{jobId, kind: "assistant.delta", text}` | Ephemeral: relayed to the browser, never stored or acked, at most 32 768 characters |
| `job.heartbeat` | `{jobIds}` | Every 15 seconds while jobs run; extends their leases |
| `job.complete` | `{jobId, result}` | `result` is checked against the job type's result schema |
| `job.fail` | `{jobId, error: {code, message, retryable, retryAfterS?}}` | `retryAfterS` (0 to 86 400) is the tool's own hint for when to try again, such as `cm`'s on `rate_limited` |
| `credits` | `{producer, render, tool}` | Free slots per concurrency class, sent whenever they change. An agent that sends no `tool` reads as 0 and gets no `tool.run` jobs |

### Hello capabilities

`hello.capabilities` is optional: `{slots: {producer, render, tool}, cm: {version} | null, tools:
ToolId[]}`.

| Field | Meaning | Used for |
|---|---|---|
| `slots` | Total slots per class (`credits` are the free ones) | Ordering agents by load in a dispatch round; the slots in `GET /api/devices/capacity` |
| `cm` | The working `cm`'s version, or null when `cm doctor` fails | The device chip and the "Studio Macs" strip |
| `tools` | Runnable tools the agent takes, each once, at most `BRIDGE_LIMITS.maxTools` | A `tool.run` job goes only to an agent that lists its tool; an agent whose breakdown engine is missing leaves out `cm.analyze` |

An agent built before capabilities sends none and is treated as before: it may take any tool,
and the credits in its `hello` stand for its slots (it is idle when it connects). The server
keeps capabilities in memory for the connection only.

### Durable event kinds

Sequence numbers start at 1 for each job and increase by one per event. A job type may only emit
the kinds its registry entry lists; another kind is not stored and is answered with an `error`
message (`invalid_event`), but it is still acked.

| Kind | `data` |
|---|---|
| `status` | `{state, message?, progress?}`: a coarse step such as `starting` or `rendering`; `progress` from 0 to 1 |
| `session` | `{sessionId}`: the producer session the job runs in |
| `tool.activity` | `{tool, summary}`: one tool use with a short, redacted summary; published as the `job.activity` live event |
| `assistant.message` | `{text}`: a complete reply; for `producer.chat` it becomes an assistant message in the conversation |
| `usage` | token and cost counts reported by the producer runtime |
| `log` | `{level: debug\|info\|warn\|error, message}` |

## Messages from the server

| Type | Payload | Notes |
|---|---|---|
| `hello.ok` | `{deviceId, serverTime, heartbeatMs: 20000, leaseMs: 600000, limits: {maxPayloadBytes, maxStreamTextLength}}` | Answer to `hello` |
| `job.assign` | `{job: {id, type, attempt, payload, workspaceId, projectId, conversationId?}, leaseMs, credentials?}` | The agent validates `payload` against the job type and rejects a bad one. `projectId` repeats `workspaceId` on the job and in its payload for agents built before projects were renamed workspaces; an agent accepts either name |
| `job.cancel` | `{jobId}` | Stop the job; the agent answers `job.fail {code: "cancelled"}` |
| `ack` | `{jobId, upToSeq}` | Cumulative: every durable event up to `upToSeq` is stored |
| `error` | `{code, message}` | A problem with one message that does not close the connection |

`credentials` is optional. It carries a per-job MCP token (`{mcp: {endpoint, token, expiresAt}}`,
where `endpoint` is a server path such as `/mcp`) for job types whose registry entry grants MCP
access. The agent keeps it in memory for that job only; agents must accept assignments without
it.

## Close codes

| Code | Meaning | What the agent does |
|---|---|---|
| `4400` | A frame failed to parse or validate, a binary frame, or a message before `hello` | Reconnects |
| `4401` | Unauthorized | Logs "re-pair required" and exits |
| `4403` | The device was revoked | Logs "re-pair required" and exits |
| `4409` | Superseded by a newer connection of the same device | Exits |
| `4426` | Unsupported protocol version | Exits; update the agent |
| `1001` | The server is shutting down | Reconnects |
| `1008` | More than 1 000 messages waiting to be handled | Reconnects |
| `1011` | The server failed while handling a message | Reconnects |

The agent exits with code 0 after `4401`, `4403`, `4409` and `4426` (and after HTTP `401` or
`403` on the upgrade), so a service manager does not restart it into the same refusal.

## Job lifecycle

```text
            enqueue (REST, MCP, scheduler)
                     │
                     ▼
   ┌──────────────► queued ──────────── cancel ────────────► cancelled
   │                 │ dispatch round
   │                 ▼
   │ requeue ◄──── dispatched ── job.reject ──► queued (attempt not counted)
   │ (not accepted   │ job.accept                or failed (invalid payload)
   │  in 30 s, lost  ▼
   │  on reconnect) running ── job.complete ──► succeeded
   │                 │  │
   │                 │  └──── job.fail ───────► failed, cancelled, or queued
   │                 │                           (retryable and the type re-queues)
   └──── lease expired, type re-queues ◄──┘
                     lease expired otherwise ──► failed {code: "interrupted", retryable: true}
```

1. **Queued.** Jobs are created by REST (a chat message enqueues `producer.chat`), MCP or the
   scheduler, after the payload passes the job registry. They wait here while no agent is
   connected.
2. **Dispatch.** A round runs when an agent sends `hello` or `credits`, when a job is enqueued,
   when a job finishes, when a held job comes due, and every 5 seconds as a safety net. See
   [Dispatch order](#dispatch-order). Each claim uses `SELECT … FOR UPDATE SKIP LOCKED`,
   filtered by the job types the agent advertised, the tools it listed, its free credits per
   concurrency class (minus assignments not yet answered), `not_before`, and `device_affinity`
   (a conversation's jobs go to the device that holds its producer session, and a review to the
   Mac that holds the analysis, unless that device is revoked). Claimed jobs become
   `dispatched`, the attempt is counted and `job.assign` is sent.
3. **Accept or reject.** `job.accept` makes the job `running` and starts its lease. A dispatched
   job not accepted within 30 seconds goes back to the queue. `job.reject` puts the job back
   without counting the attempt; reasons starting with `invalid_payload` or `invalid_assignment`
   fail it instead. After `no_credits` the server waits for the agent's next `credits`; after
   `unsupported_job_type` it stops sending that type to this connection.
4. **Running.** Durable events, heartbeats and acceptance extend the lease (`leaseMs`, 10
   minutes). Stream deltas are published to the browser as `conversation.message.delta`.
5. **Finished.** `job.complete` stores the result if it matches the registry; otherwise the job
   fails with `invalid_result`. `job.fail` with `retryable: true` re-queues job types whose
   policy is `requeue` while `attempt < max_attempts`; otherwise the job fails, or ends as
   `cancelled` when a cancel was requested and the code is `cancelled`. A studio error kind
   (`STUDIO_ERROR_KINDS`) never re-queues the job, except `agent_lost`: see
   [Retry policy](#retry-policy). Outcomes for a job that already finished, or that belongs to
   another device, are ignored.

Every status change is published as the `job.updated` live event. Re-queuing deletes the job's
stored events, because the next attempt may run on another agent whose sequence starts at 1.

### Retry policy

| Job type | Class | Attempts | When the lease expires |
|---|---|---|---|
| `system.ping` | producer | 3 | Re-queued |
| `producer.chat` | producer | 1 | Fails as `interrupted` (retryable); the user retries from the conversation |

Each job type has a time limit (`timeoutMs` in the registry): the agent's runner aborts a job
that runs past it and fails it with `timeout`. A `producer.chat` turn may run 3 hours
(`CHAT_TURN_TIMEOUT_MS`), because a production turn records voice, builds scenes and renders
through worker sessions. The lease does not cap it: every heartbeat (15 s) extends the lease, and
the job token lives for the time limit plus one lease. When a chat turn fails (an error, a
timeout, an interrupted agent) or is cancelled while its project plan is still `active`, the
server closes the plan (see [docs/studio.md](studio.md#models-plans-and-hand-offs)).

Later job types are listed in `jobRegistry` in `packages/contracts/src/jobs/registry.ts`.

**Studio error kinds.** A `tool.run` or `studio.review` job that fails with a code from
`STUDIO_ERROR_KINDS` is not re-queued as it is, even when `retryable`; only `agent_lost` and the
lease policy re-queue. The studio run's hook decides instead: for `rate_limited` (3 attempts,
waits of 5, 20 and 60 minutes, or `error.retryAfterS` when `cm` gave one), `network` (once,
after 30 s) and `item_busy` (once, after 2 minutes) it calls `jobs.scheduleRetry`, which
queues a **new** job for the same run with priority 5, `not_before` set and the key
`studio.run:<runId>:<attempt>`. Every other kind is final.

### Dispatch order

A dispatch round works one concurrency class at a time, in passes:

1. Order the ready agents that run a job type of the class and have a free slot of it by load,
   `busy / slots` (least first); equal loads are served in a rotation that starts at another
   agent each round.
2. Give each of them **one** job of the class, then pass again. The round ends for a class when
   a pass sends nothing. Two Macs with two free slots each and two queued jobs get one job each.

Queued jobs are claimed in the order `priority, created_at, id` (`jobs_queue_idx`):

| Priority | `JOB_PRIORITIES` | For |
|---|---|---|
| 0 | `interactive` | A run a person or a chat turn asked for |
| 5 | `followUp` | Automatic retries and chained reviews |
| 10 | `batch` | Research listing and extraction |

Nothing is pre-empted: a batch job that has started finishes.

- **Not before.** A job whose `not_before` is still ahead is skipped. The reaper keeps one
  timer for the earliest `not_before` of the queue and runs a round when it comes due (each new
  job re-arms it). "Try now" clears `not_before` (`jobs.releaseNow`) and wakes the dispatcher.
- **Batch reserve.** While the connected agents have `BATCH_RESERVE_MIN_SLOTS` (2) or more
  `tool` slots in all, a batch job never takes the last free one, so an interactive run can
  always start. With a single Mac, batch work queues behind interactive work.
- **Affinity.** A job bound to a Mac that is offline waits for it; a revoked Mac releases it to
  any agent.

### Capacity and wait reasons

`deps.capacity` starts as a default reader (no devices; every job waits with `no_agent`). The
bridge hub replaces its `snapshot` and `waitFor` in place with a capacity tracker
(`apps/api/src/modules/devices/capacity.ts`) that reads the hub's ready connections and answers
synchronously from a cache of the devices, the running jobs and the queue. The cache reloads
when an agent becomes ready, reports credits or disconnects, and when a job or a device changes
on the bus.

- `snapshot()` answers `GET /api/devices/capacity` (`DevicesCapacity`): each paired device that
  is not revoked with its slots and busy count per class, agent and `cm` versions and running
  jobs (with the studio run and a label such as `cm analyze` or `Eye review`), and the queued
  jobs per class. An offline device has no slots and no running jobs. The same picture is
  published as `devices.capacity.changed` when an agent becomes ready, reports credits or
  disconnects, and when a job is queued or changes status, at most once a second.
- `waitFor(job)` answers why a queued job waits (`StudioRunWait`), checked in this order:

| Reason | When | Fields |
|---|---|---|
| `backoff` | `not_before` is still ahead | `retryAt` |
| `device_offline` | Bound to a Mac that is not connected | `deviceId`, `deviceName` |
| `no_capable_agent` | Bound to a Mac that is connected but cannot run it | `deviceId`, `deviceName` |
| `device_busy` | Bound to a Mac that is connected and able | `deviceId`, `deviceName`, `ahead` |
| `no_agent` | No studio Mac is connected | |
| `no_capable_agent` | No connected Mac runs the type, has a slot of its class or lists its tool | `deviceId`, `deviceName` of one connected Mac |
| `busy` | Able Macs are connected and busy | `ahead` |

`ahead` counts queued jobs of the same class that come first in claim order and are not held;
for `device_busy`, only the ones that Mac may take.

### Cancelling

```text
 Browser               API                                   Studio agent
   │ POST /api/jobs/:id/cancel                                  │
   │ ───────────────────► │ queued: cancelled at once           │
   │                      │ dispatched or running:              │
   │                      │ set cancel_requested_at,            │
   │                      │ publish job.updated                 │
   │                      │ ─── job.cancel {jobId} ───────────► │ abort the handler
   │                      │ ◄── job.fail {code: "cancelled"} ── │
   │ ◄── job.updated ──── │ cancelled                           │
```

A job the server no longer gives an agent (for example, one that was re-queued while the agent
was away) is stopped with `job.cancel` when the agent mentions it in `job.heartbeat` or
`hello.resume`, or tries to accept it.

## Chat turn

A `producer.chat` job from a message to the streamed reply:

```text
 Browser                  API                                     Studio agent
   │ POST /api/conversations/:id/messages {text, clientMessageId}    │
   │ ──────────────────────► │ store the user message,              │
   │                         │ enqueue producer.chat                │
   │ ◄── 201 {message, job}  │                                      │
   │ ◄── job.updated queued  │ dispatch round                       │
   │                         │ ── job.assign ─────────────────────► │
   │                         │ ◄─ job.accept ────────────────────── │
   │ ◄── job.updated running │ ◄─ credits {producer: 0, …} ──────── │
   │                         │ ◄─ job.event #1 session ──────────── │ start or resume the
   │                         │ ── ack {upToSeq: 1} ───────────────► │ producer session
   │ ◄── job.activity        │ ◄─ job.event #2 tool.activity ────── │
   │                         │ ── ack {upToSeq: 2} ───────────────► │
   │ ◄── message.delta       │ ◄─ job.stream "Bridges carry …" ──── │ (batched every 100 ms)
   │ ◄── message.created     │ ◄─ job.event #3 assistant.message ── │ the full reply
   │                         │ ── ack {upToSeq: 3} ───────────────► │
   │ ◄── job.updated         │ ◄─ job.complete {sdkSessionId, …} ── │
   │     succeeded           │ store sdkSessionId and the device    │
   │                         │ on the conversation                  │
   │                         │ ◄─ credits {producer: 1, …} ──────── │
```

- **Session continuity.** The next turn's payload carries the conversation's
  `producerSessionId`, and the job has affinity to the device that holds the session. The agent
  resumes the session in the same working directory, `~/Loomcast/projects/<workspaceId>`; a job
  that moves to another device starts a new session.
- **Duplicate sends.** `clientMessageId` makes a repeated post return the stored message and its
  job instead of enqueuing again.
- **Several replies.** A turn may emit several `assistant.message` events (text before and after
  tool calls); each becomes a message. `result.finalText` repeats the last one and is not stored
  again.

## Reliability

**Heartbeats.** The server pings every socket every 20 seconds and terminates one that misses two
pongs in a row. The agent treats the server as gone after 60 seconds without a ping, drops the
socket and reconnects.

**Reconnects.** The agent reconnects with full-jitter backoff starting at 1 second and doubling to
a 60-second cap; a connection that stays up for 60 seconds resets the backoff.

**Durable outbox.** The agent appends each durable event to
`~/.config/loomcast-agent/outbox/<jobId>.jsonl` before sending it, trims the file when the server
acks, and re-sends from `lastAckedSeq + 1` after a reconnect. The server stores events with
`ON CONFLICT (job_id, seq) DO NOTHING`, so a replay is harmless.

**Resume.** On reconnect the agent lists its unfinished jobs in `hello.resume`. The server keeps
running the ones still claimed by this device (and leases them again), answers `job.cancel` for
the rest, and re-queues jobs it had dispatched to the device that the agent does not mention,
since their assignment was lost. A job whose agent stays away keeps its lease for 10 minutes;
then the reaper (every 15 seconds) applies the job type's lease policy.

**Outcomes after a reconnect.** The server never acks `job.complete` or `job.fail`; the agent
re-sends an unconfirmed outcome after reconnecting, and a duplicate is ignored. The agent's
journal (`journal.jsonl`, kept for 7 days) answers a re-assigned job that already finished with
its stored outcome instead of running it again.

**Backpressure.** When more than 512 KiB is buffered on the socket, the agent drops `job.stream`
deltas. Durable events always arrive, and the final `assistant.message` carries the full text.

## Limits and timings

| Name | Value | Constant |
|---|---|---|
| Largest frame | 1 MiB | `BRIDGE_LIMITS.maxPayloadBytes` |
| Longest stream delta | 32 768 characters | `BRIDGE_LIMITS.maxStreamTextLength` |
| Job types in `hello` | 64 | `BRIDGE_LIMITS.maxJobTypes` |
| Jobs in `hello.resume` or one heartbeat | 256 | `BRIDGE_LIMITS.maxJobsPerMessage` |
| Agent drops deltas above | 512 KiB buffered | `BRIDGE_LIMITS.backpressureBytes` |
| Server ping interval | 20 s | `BRIDGE_TIMINGS.serverPingMs` |
| Missed pongs before termination | 2 | `BRIDGE_TIMINGS.missedPongsBeforeTerminate` |
| Agent's dead-server timeout | 60 s | `BRIDGE_TIMINGS.agentDeadServerMs` |
| Job heartbeat | 15 s | `BRIDGE_TIMINGS.jobHeartbeatMs` |
| Stream batching | 100 ms | `BRIDGE_TIMINGS.streamBatchMs` |
| Accept timeout | 30 s | `BRIDGE_TIMINGS.acceptTimeoutMs` |
| Lease and disconnect grace | 10 min | `BRIDGE_TIMINGS.leaseMs` |
| Reconnect backoff | 1 s to 60 s, reset after 60 s | `BRIDGE_TIMINGS.reconnect` |
| Dispatch safety-net tick | 5 s | `DISPATCH_INTERVAL_MS` (API) |
| Lease sweep | 15 s | `REAPER_INTERVAL_MS` (API) |
| Longest single wait of the due timer | 1 h | `MAX_DUE_WAIT_MS` (API) |
| `devices.capacity.changed` | at most 1 a second | `CAPACITY_EVENT_INTERVAL_MS` (API) |
| Pairing exchanges | 10 a minute per address | `PAIRING_LIMITS.pairPerIp` (API) |

## Testing against the bridge

- `apps/api/test/bridge-support.ts` serves the app on an ephemeral port with the hub attached
  (`startBridgeServer`) and provides `FakeAgent`, a minimal agent built from the contracts codec.
- `apps/studio-agent/test/` runs the agent against an in-process fake bridge server.
- `tests/e2e/support/fake-agent.ts` pairs through the real API and answers `producer.chat` with
  streamed text. The end-to-end smoke uses it, and it runs as a script for local development; see
  [local development](local-development.md#a-studio-agent-without-a-producer-runtime).
