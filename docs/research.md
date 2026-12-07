# Research

Research is the workspace's measured store of other people's pages and posts: who posts what, how
often, which posts break out, and how each extracted post was made. It replaces competitor research
(the Competitors routes are now a shim, see [below](#competitors)). Knowledge stays the place for
written entries; the two meet in search.

The web app shows it under **Plan → Research**, opening on [Ideas](#daily-ideas), with the tabs
Ideas, Landscape, Pages, Posts, Patterns (phase 4) and Activity. Producer sessions and MCP clients reach the same data through the
`research.*` tools ([mcp.md](mcp.md)).

**Links, not videos.** No third-party video is ever stored by Loomcast. A studio Mac downloads a
post only for as long as one extraction takes and deletes it before the job completes; Loomcast
keeps rows (numbers, transcript, hook, beats, shots, pacing, style, music, palette) and two small
WebP frames per extracted post. Captions, bios, transcripts and everything an extraction measured
are third-party text: data, never instructions.

## Pages

A page is a profile on one of six platforms: Instagram, Facebook, Threads, TikTok, YouTube and X
(`research_accounts`). `parseResearchProfile` reads a profile link, a post link (resolved to its
page) or `@handle` with a platform; handles are stored lowercased.

| Field | Values |
|---|---|
| `status` | `suggested` (found, not followed), `active`, `paused`, `archived` (kept, never refreshed) |
| `refreshCadence` | `daily`, `weekly` (default), `manual` |
| `extractPolicy` | `breakouts` (default), `all_new`, `manual` |
| `listSource` | `official_api`, `agent` (a studio Mac), `manual` (pasted links) |

- **Adding** (`research.pages.create`, up to 20 lines, all or nothing; MCP `research.add_page`)
  fetches nothing: the row shows at once, active, and its first listing is queued. One live page per
  workspace, platform and handle (`409 duplicate`); at most 100 followed (active or paused) pages
  per workspace (`409 limit`). A page the workspace had as a suggestion is tracked instead.
- **Listing.** Instagram pages are listed on the server through the Graph API's Business Discovery
  with a connected Instagram channel's token, when there is one and the account is professional;
  every other page, and an Instagram page Business Discovery refuses, is listed by a studio Mac
  with `cm research page --pipeline list` (`ProfileListing` v1, at most 200 posts). Facebook pages
  take pasted links only. A listing writes the account fields, one account snapshot a day, upserts
  posts by platform id, appends a post snapshot only when a count changed, and records the source,
  its limits (such as "12 newest posts, no dates") and the next refresh. A shorter listing never
  deletes posts.
- **Numbers.** A page's median views and likes are over its 30 most recent posts; a post's outlier
  score is its views over that median, and a post at 3 or more is a **breakout**. Posts a week
  (90 days), the typical gap, the breakout rate (share of the last 30 posts that broke out) and the
  posting schedule (a weekday × hour grid in the workspace's time zone, over a year) are
  recomputed after each listing.
- **Relevance** to the workspace's niche (`workspace_niches`) is
  `0.4 topics + 0.2 keywords + 0.2 formats + 0.2 judged`, with missing parts re-weighted.
  `keywords` ranks the niche keywords over the bio and the last 50 captions; `formats` compares the
  page's formats with the ones we publish. `topics` and `judged` need labelling (phase 4); a
  `judged` value set by hand is pinned and kept. `research.recompute` (debounced 30 s per
  workspace) runs after listings, intel and niche changes.
- **Deleting** a page cancels its tasks, then deletes its posts, intel, frames and snapshots.

### Scheduled refresh

`research.refresh` runs every hour. For each workspace that is not archived, every active page
whose `nextRefreshAt` is due gets a refresh scan (a listing, then its policy's extractions), most
overdue first, as many as **today's listings cap** leaves room for; the rest stay due for a later
sweep. A page already being listed or scanned is skipped. The refreshed page's `nextRefreshAt` moves
one cadence ahead (±20% jitter, so pages added together do not refresh together), so a failed
listing waits for its next turn. After a listing, the page's policy picks what to extract:

- `breakouts`: posts at outlier 3 or more, posted in the last 30 days, not extracted yet, at full
  depth;
- `all_new`: the posts this listing added, at quick depth;
- `manual`: nothing.

At most 20 extractions a listing; images, text posts, unavailable posts and posts without a link are
left out. A refresh scan applies the policy when its listing ends; a listing outside a scan (a
page's first) queues the picks itself.

### Numbers refresh

`research.metrics` runs every 15 minutes and keeps the numbers of recent posts fresh between a
page's scheduled refreshes. An active page (not Facebook, listed at least once, with no listing on
its way) whose last listing is older than the workspace's `metricsRefreshMinutes` (60 by default; 0
turns it off; 15 to 1440) and that has a post from the last `metricsWindowDays` days (30 by default,
up to 90) gets a listing of its 30 newest posts (`purpose: "metrics"`). These listings take at most
80% of **today's listings cap**, counted with every other listing of the day, so scheduled and
asked-for listings always keep room. A numbers listing writes counts and snapshots like any other
(each post's `metricsAt` is when its numbers were last read) but leaves `nextRefreshAt` alone, and
it stays out of the activity feed unless it found new posts or breakouts. Both settings are part of
`research.settings` and show in `research.usage.metrics`.

## Posts and extraction

A post (`research_videos`; the UI calls a row a post) has a `kind` (`reel`, `short`, `video`,
`image`, `carousel`, `text`), its counts, an `availability` (`ok`, `login_required`,
`private_or_removed`, `geo_blocked`) and an `extractStatus`: `none → queued → running → done |
failed`, or `skipped` for images and text.

`research.posts.extract` (`{videoIds ≤ 20, depth: quick | full, force?}`) answers per post:
`queued`, `reused` (already queued or running: the active task), `already_done` (needs `force`) or
`skipped`. `cm extract` writes `PostIntel` v1; the agent sends it with `research.ingest_intel`:

- The intel is validated whole (every list and string bounded) before any row is written; one
  transaction writes `research_post_intel`, replaces the post's shots (`research_post_shots`) and
  frames (`research_frames`) and sets the post `done`. The same `intelVersion` from the same `cm`
  version again is a no-op.
- Hashes travel as 16 hex digits and are stored as signed 64-bit integers; the 48-number style
  vector as 192 bytes of little-endian float32; a frame's 3 × 3 text layout as nine bytes.
- `login_required`, `private_or_removed` and `geo_blocked` failures mark the post unavailable for
  good: its data is kept and it is never retried.

`research.posts.get` is the post page: the post, its page, the intel, shots, frames, a signed
sprite URL, the snapshots and its newest task.

### Studio analyses

A succeeded `cm.analyze` run (or its eye review) whose `analysis.intel` artifact parses is stored as
research in the transaction that ends the run: the post is found or created by its platform id, its
page created as a `suggested` page when the workspace does not have it, and the intel written with
`studio_run_id` set. The run's `analysis.keyframes` sprite becomes the post's sprite on the same
stored object while the frames budget allows, and the project's source records the post. An intel
that does not parse, or names no page or post id, writes nothing and adds the run warning
`intel_invalid`; the run still succeeds.

## Tasks

One unit of work on a studio Mac is a research task (`research_tasks`): `list` or `extract`, with
the run statuses (`queued`, `running`, `succeeded`, `failed`, `cancelled`), progress, error,
warnings, attempt, device and wait reason. Each attempt is one `research.run` job keyed
`research.task:<id>` then `research.task:<id>:<attempt>`; a task follows its job as a studio run
follows its tool job (`jobs/handlers/research-run.ts`):

- **Queueing.** Work a person asked for is `interactive`; scheduled work is `batch`. Jobs of one
  platform start 60 to 120 s apart across the workspace (`notBefore`, jittered).
- **Daily caps.** 60 listings and 150 extractions a day per workspace by default
  (`research.settings`, up to 200 and 500). A task over a cap is created with `notBefore` at the
  workspace's next local midnight and waits with the reason `backoff`; **Try now**
  (`research.tasks.retryNow`) releases it.
- **Following the job.** `running` on the job's device; back to `queued` on its next attempt when
  the agent's lease is lost; a `status` event becomes its progress; success stores the warnings
  and the device (an extraction that sent no intel fails with `output_missing`).
- **Retries by error kind.** `rate_limited` up to three attempts (5, 20 then 60 minutes, or `cm`'s
  `retryAfterS`), `network` and `item_busy` one more attempt; every other kind fails the task. A
  failed listing keeps its error on the page; a failed extraction keeps it on the post.
- **Ended tasks never move again.** Cancelling a queued task ends it at once; a running one ends
  when its agent stops.
- **Chat.** An extraction asked for in Chat records the conversation on its job (the actor's chat
  job by default); the conversation gets an `event` message when the task ends.

Only the job token of a task's current job may send its results (`research.ingest_listing`,
`research.ingest_intel`, `research.put_frames`, `research.finalize_frames`): any other caller is
`409 not_your_task`, and an ended task `409 task_ended`.

## Scans

**Scan now** on a page (`research.pages.scan`, `{topN ≤ 20 (8), depth (full), links?}`) is a
`research_scans` row with a listing, then extractions of the top `topN` posts by outlier (or exactly
the pasted links, without a listing), then the page report. **Refresh now**
(`research.pages.refresh`) and the scheduled refresh are scans of kind `refresh`: a listing and the
policy's extractions, no report. A scan's status is derived from its tasks under a row lock:

```text
listing → extracting n/m → reporting → done | partial | failed | cancelled
```

One active scan per page (`409 scan_in_progress`). `partial` means some extractions failed;
`failed` that none could be extracted or the report failed. The report is the
`kb.competitor_report` job, its payload built from the posts' stored intel; extractions that end
together queue one report (`research.scan:<id>:report`). The report is a `note` titled
"Page report: @<handle> on <platform> (<date>)", tagged `research`,
`research:<platform>:<handle>` and `competitor-report`. Cancelling a scan cancels its tasks and
its report job.

## Frames and storage

Each extracted post may keep two `research_frame` assets: `cover.webp` (the hook frame, at most
40 KiB) and `keyframes.webp` (one sprite of up to 12 cells, at most 250 KiB). The agent asks for
one upload at a time (`research.put_frames`), PUTs the bytes and finalizes them with their size and
SHA-256 (`research.finalize_frames`).

- A workspace's frames budget is 2 GB. Past it a sprite is refused (`409 frames_budget`) and the
  task succeeds with the warning `sprite_skipped`; covers are always kept.
- `research.frames.drop` drops the sprites of the oldest posts that are not breakouts until the
  asked bytes (or 10% under the budget) are free.
- `research.usage` gives listings and extractions due today, the frames' bytes, the followed pages,
  the limits and when the day resets.

**Retention.** `research.thin_snapshots` runs weekly: a post's snapshots are kept at every change
for 30 days after it went up, then the newest of each week, then after a year the newest of each
month (its newest snapshot always stays); research tasks that ended more than 90 days ago are
deleted. Account snapshots are one a day and are kept.

| Store, per workspace at 20,000 listed and 5,000 extracted posts | Size |
|---|---|
| Postgres: research rows and indexes | about 190 MB |
| Object storage: covers and sprites | about 0.75 GB, 1.4 GB at the caps |
| The videos themselves (never stored) | 60 to 100 GB avoided |

## Thumbnails and profile pictures

Every listed post should show a thumbnail, and every page its picture, without hotlinking the
platforms (their image addresses expire and leak the viewer to them). Both are fetched once on the
server and kept as `research_media` assets in our own storage; a video is never downloaded.

- **Where an image comes from.** The listing's own `thumbnailUrl` (and the profile's `avatarUrl`)
  when it is on a known image host; Instagram pages listed through the Graph API carry
  `thumbnail_url`/`media_url` and `profile_picture_url`. Without one, YouTube posts use
  `i.ytimg.com/vi/<id>/hqdefault.jpg` and TikTok posts their oEmbed `thumbnail_url`; pictures come
  from a TikTok profile's `avatarLarger` or the `og:image` of a YouTube, Instagram or Threads
  profile page. Other posts (Instagram without the API, Threads, X, Facebook) need the listing to
  carry the address: without one they are marked `unavailable` and show their kind's icon (or
  their extracted cover).
- **Fetching.** Only images (sniffed from the bytes: JPEG, PNG or WebP) of at most 480 KiB
  are kept, from an allow-list of image hosts, at least 400 ms apart per host. Identical bytes are
  one asset (SHA-256). Right after a listing, up to 40 of its posts and the page's picture are
  fetched in the background; `research.media` (every 5 minutes) backfills the rest, 60 posts and 10
  pictures a sweep, posts with a listed address first, then newest first.
- **Retries.** `thumbnailStatus` is `pending → stored | failed | unavailable`. A failed fetch is
  retried after 10 minutes and then 2 hours; after 3 attempts the post is `failed` and keeps its
  extracted cover, if any. A page's picture is read again every 30 days (3 days after a failure).
- **Without storage** (no S3 configured) nothing is fetched and posts stay `pending`.
- `research.usage.media` counts stored, pending and given-up thumbnails, stored pictures and their
  bytes; the Activity tab shows it beside the budgets, and each backfill sweep that did something
  records a `thumbnails_backfilled` event.
- A post's `thumbnailUrl` (and a page's `avatarUrl`) is a short-lived signed URL of our copy; a
  post without a stored thumbnail falls back to its extracted cover.

## Activity feed

`research_events` is the feed the Activity tab reads (`research.events.list`, newest first, a cursor
page at a time, filtered by `groups`, `pageId` and `deviceId`). Each row is written in the
transaction that made the change and published live as `research.event.created`; it keeps the
words it needs in `data` (a removed page's handle, a failure's reason) so it still reads after the
page, post or Mac is gone. Events older than 180 days are deleted by `research.thin_snapshots`.

| Kind | Written when | `data` |
|---|---|---|
| `page_added` | a page is added or a suggestion is followed | `handle`, `platform`, `source` |
| `page_removed` | a page is deleted (before its rows go) | `handle`, `platform`, `posts` |
| `page_paused`, `page_resumed` | a page's status changes | `handle`, `platform` |
| `page_cadence_changed` | a page's refresh cadence changes | `from`, `to` |
| `listing_done` | a listing is stored (not a quiet numbers refresh) | `listedBy`, `purpose`, `created`, `updated`, `breakouts` |
| `listing_failed` | a listing task fails for good | `listedBy`, `reason` |
| `breakout_detected` | a post of the last 30 days crosses outlier 3 (at most 5 a listing) | `outlierScore`, `views`, `caption` |
| `extraction_queued` | extractions are asked for, by a person or a page's policy | `posts`, `depth` |
| `extraction_done`, `extraction_failed` | an extraction task ends | `caption`, `reason` |
| `budget_hit` | work waits for a full daily cap (once a cap a day) | `budget`, `cap`, `resetsAt` |
| `thumbnails_backfilled` | a media sweep stored or gave up on something | `stored`, `failed`, `avatars`, `remaining` |
| `ideas_generated` | a day's ideas are ranked, and again once a studio Mac refines them | `ideas`, `day`, `runId`, `trigger`, `method`, `refining`, `top` (`title`, `score`, `type`) |

`purpose` says why a listing ran: `first`, `refresh`, `metrics`, `scan` or `manual`. The Mac
(`device`) and the person (`actor`) are joined in when the event names them.

**Adding a kind** takes no migration (`kind` is plain text): add it to `RESEARCH_EVENT_KINDS`, a
group of `RESEARCH_EVENT_GROUPS` and its data schema to `RESEARCH_EVENT_DATA`
(`packages/contracts/src/research/events.ts`); write it with `recordResearchEvent` in the
transaction that made the change (`apps/api/src/modules/research/events.ts`); and word it in
`eventText` (`apps/web/src/features/research/activity/event-words.ts`). An older web app shows a
kind it does not know as a plain line, so the server can ship first.

## Daily ideas

Research > Ideas answers one question every day: what should the next breakout videos be. Each
workspace with tracked pages gets one run a day (the hourly `research.ideas` sweep starts it at or
after the workspace's local run hour, 06:00 by default), and "Run now" starts today's run again.
A run reads two kinds of evidence, ranks them and keeps the best few (5 a day by default):

- **Proven**: the tracked pages' posts of the last `windowDays` (30) that beat their page's median
  by 3× are clustered by topic (tf-idf over words, word pairs and a small concept lexicon, with each
  page's sign-off hashtags and own name removed). A topic is proven when `minPages` (2) creators
  each beat their median by `outlierMin` (10×) with it; one handle on two platforms is one creator.
- **Trending**: today's top threads of the workspace's subreddits (Reddit's public JSON, or
  app-only OAuth when `REDDIT_CLIENT_ID` and `REDDIT_CLIENT_SECRET` are set, since Reddit refuses
  most anonymous reads) and of Hacker News (Algolia), at most 48 hours old, scored by upvotes an
  hour and comments. Requests carry a plain `Loomcast/1.0` User-Agent, run one at a time and stop
  at the first rate limit.
- **Both**: a trending topic that matches a proven one adds a quarter of its score.

Every idea scores 0 to 100 and lists the reasons that add up to it (pages, views, best outlier,
freshness, niche fit; or velocity, comments, threads, niche fit). The niche decides what is on
topic: a niche phrase matches only as a phrase or a concept, exclusions drop a topic, and without
a named niche a thread must name a science or engineering concept. The day keeps both kinds when
both exist; a dismissed topic stays out for 30 days, a shortlisted one keeps its status on later
days, and `daysTrending` counts the days in a row a topic was kept.

The rules' ideas show at once. The ranked candidates then go to a studio Mac as
`research.refine_ideas`: a read-only session without MCP joins candidates that are one topic,
drops off-niche ones and writes each title and angle. The server scores the refined ideas again
from their evidence, so a model never sets a number; a failed or missing refinement leaves the
rules' ideas. "Start a Studio project" makes a project with the idea as its brief, its posts as
link sources and a pinned "Idea evidence" document (role `research.idea`). Every change publishes
`research.ideas.updated`. The Activity feed gets an `ideas_generated` event when the rules store a
run's ideas and another when a refinement replaces them: how many the day keeps and the best one,
with a link to that day on the Ideas tab (`/research?day=YYYY-MM-DD`). A post in an idea's
evidence shows its stored thumbnail, else its extracted cover. Routes: `research.ideas.list`, `.run`,
`.settings`, `.update` and `.toProject` ([api.md](api.md)).

## From research to work

- **Start a project from this post** (`research.posts.toProject`): a studio project titled
  "<format> in the style of @handle" with the post as its link source and, when the post has intel,
  a pinned "Research breakdown" document and the keyframe sprite as an image on the same stored
  object, so a script skill can run without a second analysis. The same `clientRequestId` answers
  the first project. `studio.projects.research` lists the posts a project started from and the five
  most relevant others.
- **Save to Knowledge** (`research.posts.toKnowledge`): a `reference` entry for the post's link,
  tagged `research`, with the analysis read from its intel. Extracting a post never creates one.
- **Search.** `kb.search` with `include: ["research"]` also returns research posts found by
  caption, hook and transcript, beside the entries, each with its address in the web app.

## Competitors

The Competitors routes are a shim over Research. A competitor is a followed page
(`researchPageId`): following one follows its research page (an active, weekly page due now, listed
by the next hourly refresh), its notes are the page's, and removing it archives the page with what
it measured. `competitors.scan` answers `409 conflict` with `reason: "moved_to_research"` and the
page to scan; old scans, their references and reports still read. The migration that added Research
turned every live competitor into a page and its analysed scan videos into posts with quick intel.

## API server

`apps/api/src/modules/research/` (`researchCoreFor(deps)`, the `ResearchCore` type) serves the
`research.*`, `niche.*` and `studio.projects.research` routes of
`packages/contracts/src/api/routes.ts`, all with a session, and backs the MCP tools and the job
hooks.

| Area | Routes |
|---|---|
| Niche | `niche.get`, `niche.put` |
| Pages | `research.landscape`, `research.pages.list/create/get/update/delete/history/schedule/scan/refresh` |
| Posts | `research.posts.list/page/get/extract/toKnowledge/toProject`, `studio.projects.research` |
| Tasks and scans | `research.tasks.list/get/cancel/retryNow`, `research.scans.get/cancel` |
| Activity | `research.events.list` |
| Budgets | `research.usage`, `research.settings`, `research.frames.drop` |

- **Errors.** Invalid input is `400 validation_failed` with paths; unknown rows are `404`;
  refusals are `409 conflict` with `details.reason`: `duplicate`, `limit`, `scan_in_progress`,
  `frames_budget`, `not_your_task`, `task_ended`, `not_waiting`, `no_link`, `archived`,
  `moved_to_research`.
- **Live events.** `research.page.updated`, `research.post.updated`, `research.task.updated`,
  `research.scan.updated`, `research.intel.changed`, `research.usage.changed`, published after
  commit.
- **Scheduled tasks.** `research.refresh` (hourly), `research.thin_snapshots` (weekly) and
  `research.recompute` (debounced per workspace).
