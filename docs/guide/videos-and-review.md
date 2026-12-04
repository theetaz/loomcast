# The Library and review

Every short video in Loomcast is a content item. It starts as an idea, the studio agent produces it step by step, and a person decides whether it is good enough to publish. This page explains the states a video passes through, where to find your videos, how to watch and check a video on its page, and how to approve, send back or reject it.

## The pipeline

A video moves through these states in order. The state is shown as a coloured label everywhere a video appears: in the Library, on the board, on the Review page and on the video's own page.

| Label | What it means | What moves it here |
|---|---|---|
| **Idea** | A title and an optional pitch. Nothing has been made yet. | Adding an idea, or restoring an archived video. |
| **Script** | The video has a script. | The studio agent writes or revises the script, you edit it, or someone requests changes. |
| **Storyboard** | It also has a storyboard: one card per segment of the script. | The studio agent lays out the storyboard, or you edit it. |
| **Voice** | It also has a voice take. | The studio agent records the script with the voice provider (ElevenLabs), or you pick another take. |
| **Render** | It also has a rendered video and a poster. | Only when production was asked to stop after the render. |
| **In review** | A rendered video waits for a person's decision. | The render finishes, or a finished video is submitted for review. |
| **Approved** | A person approved the current version. | **Approve**. |
| **Scheduled** | Approved, with its posts queued for their slots. | Approval, once the video has at least one post planned on a channel. |
| **Published** | Its first post went out (live, or recorded as a dry run). | The publisher, at the post's time. |
| **Archived** | Out of the pipeline and hidden from the Library. | **Archive** or **Reject**. |

The production work (script, storyboard, voice and render) runs as jobs on the studio agent on the Mac. If the studio agent is offline, the jobs wait in the queue and start when it comes back. See [The studio agent](studio-agent.md).

### Producing a video

You rarely need to run each step by hand. **Produce** (on a video's page) or **Produce through review** (in a video's **⋯** menu in the **Library**) starts autopilot: the studio agent runs the first missing step, and each step that succeeds starts the next one, until the video is rendered and lands in review.

Autopilot stops and the video page shows the reason as its last error when:

- a job fails or is cancelled;
- the video changed while the job ran, so its result no longer fits;
- the next step cannot start, for example because the series' format has no voice set.

Fix the cause and press **Produce** again. It continues from where the video is. A manual step (for example editing the script) turns autopilot off so it never overwrites your work.

While a job runs, a banner on the video page says what is happening ("Waiting for the studio agent to pick it up.", "The studio agent is working on it.") with a **Cancel** button.

### Approval is always a person's decision

The producer session can also hand in a finished render itself. Through the MCP tool for submitting content, it uploads the video and its poster and submits them as a new version, and the video goes straight to **In review**. This never approves anything. The producer session and ordinary access tokens cannot approve; only a person can: in the web app, or the owner from an MCP client with an access token that has the admin permission (the `content.review` tool, which also lets the owner schedule posts). See [MCP server](../mcp.md#owner-review-and-publishing-tools).

The one exception is a series whose format is set to **Publish automatically** and whose channels do not require approval: there the system approves a video when it enters review. See [Approval rules](publishing.md#approval-rules).

## The Library

**Library** in the sidebar, under **Publish**, holds everything the open workspace posts: reels, videos, carousels, photos, stories and text posts, from first idea to published. To see another brand's Library, switch workspace with the switcher at the top of the sidebar. **New post** and **New idea** sit at the top right.

![The Library: the workspace's posts with type chips, filters and the New idea button](images/library.png)

### Types

The chips above the filters pick the post types to show: **All**, **Reels**, **Videos**, **Carousels**, **Photos**, **Stories** and **Text**. Press one or more; **All** shows every type again. Each chip counts what choosing it would list with your other filters, and a type with nothing in it stays in the row, dimmed. The chosen types are part of the address (`?types=reel,carousel`), so a link keeps them. **Reel** means a vertical short video and **Video** a horizontal or long-form one.

### Filters and views

- **Table**, **Board** and **Grid** switch between a sortable list, a board with a column per state and a grid of cards.
- **Search titles and pitches** filters as you type.
- **Any state** limits the list to one or more states.
- **All series** limits it to one series.
- **Target** takes a date range for the target date.
- **Clear filters** clears the types too.
- Click a title to open it. The **⋯** menu on a row offers **Produce through review**, **Open** and **Archive**.

The table's columns show the type, the series, the state, the current version (**v5** is the fifth version), the target date (red when it has passed), the video length once rendered, and when it was last updated.

In the grid every card is the same size, whatever its type: a horizontal video sits whole inside the box with bars above and below, a text post shows its first words, a story has a ring, and every card names its type at the top left.

### Where Production and Skills & tools went

The Library used to be called **Videos**, with **Production** and **Skills & tools** tabs. They moved to **Studio**: the Production board is the **Board** of **Projects**, at the same address, and the skills and tools are the [Skills and Tools catalogues](studio.md), each with a **Used here** filter for what this workspace's videos were made with. Old links still open the right page.

### Adding an idea

1. Press **New idea** (top right of the **Library**, or on a series page).
2. Enter a **Title**. Add a **Pitch** if you want: the angle, the hook, or what the viewer should take away.
3. Optionally choose a **Series** of the workspace. The video then follows that series' format.
4. Press **Add idea**. A message confirms it with an **Open** link.

The new video belongs to the open workspace and is in the **Idea** state. Press **Produce** on its page to have the studio agent make it.

## The video page

Click any video to open its page. Above the title, a back link returns to where you opened it from (**Review**, **Library**, **Calendar**, a series), with that list's filters and page as you left them; the breadcrumbs at the top lead to the same place. A video opened from the review queue also shows its place in the queue ("1 of 3") with arrows to the previous and next video.

The header shows the series and format, the title (the pencil renames it), the state, the version, the length, the due date and when it last changed, and the pitch (**More** shows all of it). On the right are at most two buttons and a **⋯** menu, depending on the state:

| State | Buttons | In **⋯** |
|---|---|---|
| In review | **Approve**, **Request changes** | **Reject…**, **Archive…**, **Download video**, **Copy link** |
| Approved or scheduled | **Schedule** | **Archive…**, **Download video**, **Copy link** |
| Idea to Render | **Submit for review** and **Produce** | **Render the video** (when there is a voice but no video), **Archive…**, **Copy link**, **Download video** |
| Archived | **Restore** | **Copy link** |

When **Approve** is greyed out, hovering it says why: "Approving needs a rendered video." or "A job is still running." On a phone the review buttons sit in a bar at the bottom of the screen.

![A video in review: the player beside the Storyboard tab, the decisions in the header](images/content-item.png)

### The player

A rendered video plays beside the tabs, and stays in view while you scroll them. Click the picture, or press **Space**, to play or pause. Under it are the timeline (with a tick for each storyboard scene), the time, frame stepping, playback speeds from 0.5× to 2×, mute and full screen.

With the player focused, these keys work:

| Key | Does |
|---|---|
| **Space** or **k** | Play or pause |
| **←** **→** | One second back or forward (**Shift**: five seconds) |
| **,** **.** | One frame back or forward |
| **[** **]** | The previous or next scene |
| **l** | Loop the current scene on or off |
| **m** | Mute |
| **f** | Full screen |

### Platform previews and safe areas

**Preview** above the player shows the video as it will look in each app, so you can check that no caption or logo sits under the app's own buttons. Choose **Clean** (the bare video), **All platforms** (the tightest safe area of them all), or **Instagram Reels**, **Facebook Reels**, **Threads**, **X**, **TikTok** or **YouTube Shorts**. A platform the video already has a post on is marked "scheduled"; TikTok and YouTube Shorts are marked "preview only" because Loomcast does not publish there.

- **Interface** draws the app's buttons, caption and navigation over the video, with the channel's handle.
- **Safe area** shades the edges the app covers and outlines, with a dashed box, where text and logos are safe. For Instagram it also marks the 4:5 feed and 3:4 grid crops.

The line under the player gives the margins in pixels of a 1080 × 1920 video and how sure they are: **Official** (Meta publishes them), **From the ad spec** (TikTok, YouTube Shorts) or **Estimate** (X, Threads). Your choice is remembered for the next video.

![The Instagram Reels preview with its interface and safe area over the video](images/content-item-preview.png)

### Script, Storyboard, Voice and Details

The tabs show the parts of the video:

- **Script**: the hook, the segments with their timing, the call to action, the caption and the hashtags. Once the video is rendered, each segment has a play button and its time seeks the player there. **Edit script** opens the editor; **Save as new version** keeps your change as a new version. Saving a changed script drops the voice and the video, which are then made again from the new words. **Compare with…** shows the differences against another version.
- **Storyboard**: the video scene by scene. See below.
- **Voice**: every voice take the video has had. **Use this take** switches to an earlier take; **Regenerate** records a new one.
- **Details**: the file (name, resolution, length, frame rate, codecs, bit rate, size and checksum) with **Download**, and the production steps when a producer outside Loomcast reports on the video.
- **Chat**: a conversation with the producer session about this one video. On a wide screen it is a column to the right of the tabs instead.

A composed post (a photo, carousel, story or text post) has a **Post** tab with its own preview instead. If a part does not exist yet, the tab says so ("No script yet", "No file yet.").

### Playing scene by scene

The **Storyboard** tab lists the scenes in order: their number, a play button, the start time, the length, what is said or shown, and the card's slots. Above them, a strip shows every scene as a block as long as the scene; the one playing fills as it plays.

- The play button, or a block of the strip, plays just that scene and stops at its end. Turn on **Loop scene** to play it over and over while you look closely.
- The start time seeks the player there without playing.
- **↑** and **↓** move between scenes, **Enter** or **Space** plays or pauses, and **l** turns the loop on or off.
- A scene's **⋯** menu offers **Play scene**, **Play from here**, **Loop scene**, **Copy link to scene** (a link that opens the video at that scene), **Download clip** and, where you can edit, **Edit slots**.

**Download clip** cuts the scene out of the video in your browser and saves it as an MP4; a message follows the progress and has **Cancel**. Some browsers can only cut at the nearest keyframe, and the message then says where the clip starts. A browser that cannot cut video at all gives the scene's times to copy instead; download the full video and cut it elsewhere.

Without a rendered video the scenes are listed with their times but cannot play ("Play scenes once the video is rendered.").

### Versions

Every change makes a new version: each step of the studio agent, each edit you make and each submission from an MCP client. Versions are never changed or deleted. The version button at the right of the tab bar ("v5 · Current") lists each one with its state, who made it ("By the studio agent", "Edited here", "From an MCP client"), icons for the parts it has, and the review decisions taken on it. Pick a version to view it, or compare its script with the one on show; edits always start from the current one.

One pass from idea to review makes versions 2 to 5 (script, storyboard, voice, render). A revision after a request for changes adds four more.

## Deciding on a video

You can decide from the video's page (the buttons in its header) or straight from **Review** (below). Watch the video first.

### Approve

Press **Approve**. Approving needs a rendered video. The video moves to **Approved**, and to **Scheduled** as soon as its planned posts are queued. See [Channels, calendar and publishing](publishing.md). On the video's page, the message that confirms it offers **Next video** in the review queue, or **Back to Review** after the last one.

### Request changes

**Request changes** opens the same dialog everywhere.

![The Request changes dialog](images/request-changes.png)

1. In **What should change?**, write what you want, for example "The hook runs long. Open on the falling toast." Opened from a player, **Add 0:12** puts the player's time into your note where the cursor is.
2. The note under it says where the video goes: always back to **Script**.
3. Tick **Also ask the studio agent to rewrite the script now** if you want the studio agent to do the work. It writes a new version from your note, storyboards, voices and renders it again, and brings it back to review. The box starts ticked for a video made in Loomcast. It starts unticked for one that a producer outside Loomcast (such as Content Machine) reports on, because that producer revises the video from its own files; the note then names the producer.
4. Press **Request changes** (or ⌘Enter, Ctrl+Enter on Windows and Linux).

The video leaves the review queue and a message says it is back in Script, with **Show on board**: that opens the **Library** filtered to Script, or the Production **Board** for a reported video, with the video highlighted. On the Production board the card stays under **Script** with your note until its producer reports again.

### Reject

Choose **Reject…** and confirm. The video is archived and leaves the pipeline. You can restore it later as an idea.

### Archive and restore

**Archive…** takes a video out of the pipeline at any stage and hides it from the **Library**; any open posts are cancelled. **Restore** on an archived video brings it back as an idea.

Every decision is kept with the version it was about and shown in the versions list.

## Review

**Review** in the sidebar, under **Publish**, is where the open workspace's videos wait for your decision before their posts are due to go out. It has two tabs, each with its count: **To review** and **Missed posts**. The tab you are on is part of the address, so Back returns to the other one. The number next to **Review** in the sidebar is the **To review** count.

![The Review page: the videos waiting, as a table](images/review.png)

### To review

Every video in review, the nearest slot first. Videos without a planned post come after the others, the longest waiting first. The summary above the list counts the videos waiting and how many are due within a day.

The buttons at the right of the summary switch between a **Table** and a **Grid**; your choice is remembered in this browser.

- **Table**: each row shows the poster, the title and series, the format, version and length, the channels its posts go to, and the time left before its first slot. The countdown turns blue within three days, amber within a day and red under two hours or once the slot has passed. A video with no post planned shows its target date instead, or **No slot** when it has neither.
- **Grid**: a card per video. **Play** plays the video in the card, with sound; only one plays at a time.

Every row and card has **Approve**, **Request changes** and a **⋯** menu. The same menu opens with a right-click, or with Shift+F10 or the Menu key: **Watch**, **Open**, **Open in new tab**, **Approve**, **Request changes…**, **Copy link**, **Download video**, **Reject…** and **Archive…**.

A video you decide on leaves the list at once and the next one moves up; the counts follow. Decisions taken on a video's page or by someone else show up here too. A long list is split into numbered pages; the page and the number of rows per page are part of the address.

### Watching without leaving the list

Click a poster (or **Watch** in the menu, or the expand button on a playing card) to watch the video in a large player over the list. Approve or request changes there; the player moves on to the next video, and closes after the last one. **‹** and **›**, or the arrow keys, step through the page's videos, and **Open full page** opens the video's page. The address names the video being watched, so a link to it opens the player too.

![The quick-look player over the review queue](images/review-quick-look.png)

| Key | Does |
|---|---|
| **j** **k** (or **↓** **↑**) | Move between the videos |
| **Space** | Watch the selected video |
| **Enter** | Open the selected video's page |
| **←** **→** | In the player: the previous or next video |
| **Esc** | Close the player, a menu or a dialog |

No key alone approves, requests changes or rejects: approving lets the video's posts go out, so it always takes a click.

### Missed posts

A post is missed when its time comes before its video is approved. Missed posts are listed the most recent first. To publish one anyway:

1. Approve the video.
2. Press **Reschedule** on the missed post, pick a **New time** at least two minutes ahead, and confirm.

The post waits for its new time and publishes once the video is approved. If you do not want it, leave it.

## When something goes wrong

- **Produce or Approve is greyed out.** A job is already running on the video. Wait for it, or cancel it from the banner.
- **The voice step is refused.** The series' format has no voice set. Set one in the format editor ([Series and formats](series-and-formats.md)) and press **Produce** again.
- **A job never starts.** The status pill in the top bar says the studio is offline. Start the studio agent on the Mac ([The studio agent](studio-agent.md)).
- **The render fails with a storyboard issue.** A frame runs longer or shorter than its card allows, or past the end of the voice. Revise the storyboard or regenerate the voice, then render again.
- **"Showing v3, an earlier version."** You are looking at an older version from the version button. Pick the version marked **Current** to go back.
- **"This browser can't cut clips."** Your browser cannot cut video. Download the full video and use the scene's times to cut it elsewhere.

For more, see [Troubleshooting](troubleshooting.md) and the technical [pipeline guide](../pipeline.md).
