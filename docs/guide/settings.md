# Settings

Loomcast has two kinds of settings:

- **Workspace settings** belong to the open workspace: its name, description, icon, colour and time zone, its publishing channels and its API clients. Each workspace has its own. Open them from **Workspace settings**, the last of the workspace's items in the sidebar, or **Settings** on the workspace's overview.
- **Account settings** are not part of any workspace: the studio agents paired with Loomcast, access tokens for other tools, members and the scheduler's failed tasks. Open them from **Account settings** at the bottom of the sidebar, below the line, where it is the same in every workspace.

You can also type a section's name in **Search or jump to…** (⌘K).

Every member is either the owner or an admin, and both see every workspace. Admins can use every tab except **Members** in account settings and **API clients** in workspace settings, which only the owner sees.

## Workspace settings

Workspace settings has three tabs: **General**, **Channels** and **API clients**. It opens on **General**. The tabs always act on the open workspace; switch workspaces with the switcher at the top of the sidebar to change another one.

### General

**General** holds the workspace's **Name**, its description (**About**), its **Icon and colour**, its **Time zone** (the calendar's default) and **Archive this workspace**. Each is described in [Workspaces and the producer chat](workspaces.md#workspace-settings).

### Channels

**Channels** are the accounts the workspace's series publish to: Facebook Pages, Instagram and Threads accounts. Each channel belongs to one workspace, and this tab lists only the open workspace's channels. You can also open it from the settings icon next to **Channels** in the sidebar, or **Manage channels** on the overview.

From this tab you:

- connect an account with **Connect**, or add a channel to plan posts on before connecting one with **Add planning channel**. After the sign-in, Loomcast asks which workspace the accounts join, starting with this one;
- see each channel's status: **Active**, **Not connected**, **Needs reconnect** or **Disabled**;
- turn **Dry run** on or off. Dry run records the exact request a post would send without publishing it;
- turn **Approval** on or off. Approval makes every post on the channel wait for a person, whatever the series' publish mode;
- use **⋯** to **Rename…**, **Reconnect** or **Disconnect…** a channel.

A banner at the top says when the whole server is in dry-run mode or publishing is paused. A channel marked **Dry-run only** cannot publish live on this server.

How to connect each platform, what happens when an account is already in another workspace, how to go live and how to fix channels that need reconnecting is in [Channels, calendar and publishing](publishing.md).

### API clients

**API clients** let another backend you run schedule posts on the workspace's channels through Loomcast's REST API, each channel at a level you pick (read, write or publish). A client belongs to the workspace it was created in and can only be given that workspace's channels. Only the owner sees this tab. See [API clients](api-clients.md).

## Account settings

Account settings has one tab per section: **Devices**, **Access tokens**, **Members**, **Scheduler** and **Storage & archive**. **Members** and **Storage & archive** are shown only to the owner. Opening **Account settings** without a tab takes you to **Devices**.

Channels and API clients used to be tabs of a single Settings page, shared by every workspace. Old links to `/settings/channels` and `/settings/api-clients` now open those tabs in a workspace's settings.

### Devices

**Devices** lists the studio agents paired with Loomcast. One studio agent works for every workspace. A studio agent is the program on your Mac that renders videos and runs producer work; see [Setting up the studio agent](studio-agent.md).

![The Devices tab with one online and one offline studio agent](images/settings-devices.png)

The **Studio agents** table shows, for each device:

| Column | What it shows |
|---|---|
| **Name** | The name given when the device was paired |
| **Platform** | The Mac's system and processor |
| **Agent** | The studio agent's version |
| **Status** | **Online** while the agent is connected, **Offline** otherwise |
| **Last seen** | When the agent was last connected, or **Never** |

The **Studio online** pill in the top bar is green when at least one device is online. A device that is **Offline** cannot take jobs; work waits in the queue until a studio agent comes back online.

#### Pair a device

1. Select **Pair a device**. The **Pair a studio agent** dialog shows a pairing code.
2. Under **Run on the Mac**, select the copy button and run the command in a terminal on that Mac, from the Loomcast repository. It looks like this:

   ```bash
   pnpm agent pair --server https://loomcast.example.com --code <code>
   ```

   With the studio agent installed, `studio-agent pair` takes the same options.
3. Keep the dialog open. It shows "Waiting for the agent to connect…", then closes with **Studio agent paired** once the Mac connects.

![The pairing dialog with a pairing code and the command to run](images/settings-devices-pair.png)

A code lasts ten minutes and works once. If it expires, select **Get a new code**. The full set-up, including installing and starting the agent, is in [Setting up the studio agent](studio-agent.md).

#### Revoke a device

Revoke a device you no longer use, or one that was lost or replaced.

1. Select the revoke icon at the end of the device's row.
2. Select **Revoke device** to confirm.

The device disconnects at once and cannot take render jobs until you pair it again.

### Access tokens

**Access tokens** are for connecting other tools to Loomcast over MCP, for example an editor or a research notebook that should read or create workspaces. The studio agent does not need one; it uses its own device token from pairing.

![The Access tokens tab with two tokens and the MCP client configuration](images/settings-tokens.png)

The table shows each token's **Name**, the start of the **Token**, its **Scopes**, when it was **Last used** and when it was **Created**.

#### Create a token

![The New access token dialog with a name and the scope switches](images/settings-tokens-new.png)

1. Select **New token**.
2. In **Name**, name it after the tool that will use it, for example "Editor on my laptop". Create one token per tool, so you can revoke one without breaking the others.
3. Turn on the scopes the tool needs:

   | Scope | Allows |
   |---|---|
   | **Read** (`mcp:read`) | List workspaces and read their details |
   | **Write** (`mcp:write`) | Create workspaces and change them |
   | **Admin** (`mcp:admin`) | Everything the owner can do. Only the owner sees and can grant it |

4. Select **Create token**.
5. Select **Copy token** and paste it into the tool's settings. This is the only time the token is shown; Loomcast keeps just enough to recognise it. If you lose it, revoke it and create a new one.
6. Select **Done**.

#### Connect a tool

Under **Connect an MCP client**, copy the configuration and paste it into the tool's MCP settings. Replace `<your-access-token>` with the token you copied. Key names differ a little between tools, but most accept this shape. The full reference, including every tool and error, is in the [MCP documentation](../mcp.md).

#### Revoke a token

Select the bin icon at the end of the token's row, then **Revoke token**. Tools using it lose access at once. This cannot be undone.

### Members

**Members** is where the owner invites people and manages their access. Only the owner sees this tab.

![The Members tab with an owner, an active admin, an invited admin and a disabled member](images/settings-members.png)

The table shows each member's name and email, **Role**, **Last sign-in** and **Status**:

| Status | What it means |
|---|---|
| **Active** | The member has set a password and can sign in |
| **Invited** | The member has an invitation but has not set a password yet |
| **Disabled** | The member's access was disabled. They cannot sign in |

There are two roles. The **Owner** manages members. Everyone invited joins as an **Admin**: they can work in every workspace, but cannot manage members or API clients.

#### Invite a member

![The Invite a member dialog with the email and name fields](images/settings-members-invite.png)

1. Select **Invite member**.
2. Enter their **Email** and **Name**, as teammates will see it.
3. Select **Create invitation**.
4. Select **Copy link** and send the link to them privately, for example in a direct message. Loomcast does not email it for you.
5. Select **Done**.

The link opens a page where they choose a password (at least 12 characters) and join Loomcast. It works once and lasts 7 days. This is the only time the link is shown; if it gets lost, create a new one with **New password link**.

#### Send a new password link

Use this when a member has forgotten their password, or an invitation expired.

1. Select **⋯** at the end of the member's row, then **New password link**.
2. Select **Create link**.
3. Copy the link and send it to them privately.

Any earlier link for them stops working. Their current password keeps working until they use the new link, and their other sessions end once they set the new password. A reset link lasts 24 hours and works once.

#### Disable a member

1. Select **⋯** at the end of the member's row, then **Disable access**.
2. Select **Disable access** to confirm.

They are signed out everywhere and cannot sign in again. Their access tokens and unused links stop working, and the studio devices they paired are disconnected and revoked. Their work stays in the workspaces.

### Scheduler

The scheduler is the part of the server that plans cadence slots, starts production, publishes posts, checks their status, refreshes channel access and pulls insights. **Scheduler** shows the tasks that need you, for every workspace at once.

![The Scheduler tab with two dead tasks and their last errors](images/settings-scheduler.png)

The line above the table says when the scheduler last ran and whether publishing is live or dry-run. If it last ran more than five minutes ago, the line turns amber and says "Check that the server is running." If it says "The scheduler hasn't run yet.", the server's scheduler has not started; see [Deploying and running the server](operations.md).

**Tasks needing attention** has two views:

- **Dead**: every attempt of the task failed. Each task gets 3 to 5 attempts, with growing waits between them.
- **Failed**: the task hit an error that retrying on its own cannot fix.

Each row shows the **Task** (such as **Publish a post** or **Verify channel access**), what it is **For**, the **Attempts** used, the **Last error** and **When** it ended.

#### Retry a task

1. Read the **Last error** and fix the cause first. For example, reconnect a channel in its workspace's **Workspace settings → Channels** when the error is about access, or wait for the platform when it timed out.
2. Select **Retry**. The task runs again now with a fresh set of attempts, and Loomcast shows **Task queued again**.

If another run of the same task is already waiting or running, the retry is refused. A post that failed to publish is handled on the post itself; move it to a new time on the calendar to queue it again (see [Channels, calendar and publishing](publishing.md)).

### Storage & archive

Loomcast keeps every video on its own server. **Storage & archive** (owner only) moves the videos of posts that went out long ago to your Google Drive, so the server keeps room for new work. Each archived item keeps its record and a small thumbnail, so the calendar and the library still show it, and the video downloads or comes back with one click.

The page has six parts, top to bottom.

**Google Drive.** Select **Connect Google Drive** and sign in with your Google account. Loomcast asks only for permission to see the files it creates, and puts them in a folder of its own: `VPS Backups/loomcast/` on the live server, `VPS Backups/loomcast-localhost/` when you run Loomcast on your computer. **This environment** shows which server you are looking at. A copy of the live database on your computer shows the live server's connection as "Connected on another environment" and never uses it; connect Drive there separately if you want to try archiving. **Disconnect** removes Loomcast's access; archived files stay in your Drive, and you reconnect with the same Google account to reach them again. If the card says "Not configured on this server", the server needs a Google client first (see [the runbook](../runbooks/google-drive-archive.md)).

**Archive policy.** Automatic archiving is off until you turn on **Archive automatically every day**. You choose how many days after its last publish a video moves (**Archive after**), the smallest file worth moving, the hour of the daily run (in UTC, with your own time beside it), how much one run may move, how long the temporary public copies made for Facebook and Instagram are kept, and which workspaces take part. Select **Save**; turning archiving on asks you to confirm first.

**Database backups.** The server backs up its database every night. Turn on **Copy nightly backups to Google Drive** to keep a copy in your Drive as well, in `VPS Backups/loomcast/database/`. Each backup is encrypted on the server with your own age key before it leaves, so only your private key can open it. Drive keeps the newest 14 daily and 8 weekly backups. New backups are copied within the hour; **Copy now** copies at once. The card shows when the last copy was made and how many copies Drive holds. If it says the server doesn't hand backups over yet, the server needs the age key first (see [the runbook](../runbooks/backup-and-restore.md#copy-in-google-drive)).

**Server storage.** The figures show what the server holds by kind and by workspace, what is already in Drive, and what archiving has freed. The line under them says what the next run would move. **Run now** starts a run at once, even while automatic archiving is off. Each file is uploaded, checked in Drive, and only then deleted from the server.

**Archive runs** lists past runs with what each one moved and freed; **Details** shows the files a run could not move and why.

**Kept on server** lists media of posts that failed, were missed or were cancelled and never went out. Loomcast never archives those on its own. Select items, then **Archive to Drive anyway** or **Delete from server** (which deletes the files for good; the items and their thumbnails stay).

#### An archived video

On an item whose video is in Drive, the player is replaced by the thumbnail with an **In Google Drive** badge:

- **Download** saves the original file. It comes from Google Drive, so it can take a moment to start.
- **Restore** puts the video back on the server, for example to post it again. The copy in Drive stays.
- **Discard** (owner only) stops offering the video in Loomcast. Tick **Also delete permanently from Google Drive** and type `DELETE` to delete the Drive copy too.

Lists mark archived videos with a small cloud on their picture.

## The user menu

Your name and email are at the bottom of the sidebar. Select them to open the user menu:

![The user menu open at the bottom of the sidebar, with the theme choices and Log out](images/user-menu.png)

- **Theme**: choose **Light**, **Dark** or **System**. The change applies at once and is remembered on this browser.
- **Log out**: signs you out of this browser.

There is no profile page. To change an admin's password, the owner sends them a new password link (see [Send a new password link](#send-a-new-password-link)).
