# Google Drive archive setup

Loomcast moves videos of posts that went out long ago to the owner's Google Drive (Settings →
Storage & archive). This runbook is the owner's checklist for the Google OAuth client it needs, the
server settings that client produces, and the first rollout on localhost and production.

The client ID is not secret, but the client secret is. Secrets never go into this repository, a
chat, an issue or shell history; they go only into the server's env file (or the local `.env`).
Commands and values below use placeholders such as `<client-id>`.

## What Loomcast asks Google for

| Scope | Why |
|---|---|
| `https://www.googleapis.com/auth/drive.file` | Create folders and files, and read, download and delete only the files Loomcast itself created |
| `openid`, `email`, `profile` | The account's email and name, shown on the Drive card |

Loomcast never asks for full Drive access. A consequence of `drive.file`: Loomcast cannot see
folders you made yourself. It creates its own `VPS Backups` folder at the top of your Drive the
first time you connect, even if one with that name already exists. Leave Loomcast's folders where
they are; moving its files out of them stops Loomcast from deleting them (it refuses to delete
anything outside its own folder).

The sign-in uses offline access with a fresh consent and PKCE, so Google returns a refresh token
every time. The refresh token is sealed with the server's `LOOMCAST_ENCRYPTION_KEY` and never
logged.

## Step 1: create the Google Cloud project and enable the Drive API

1. Open <https://console.cloud.google.com/> with the Google account whose Drive will hold the
   archive.
2. Create a project (for example `Loomcast`), or choose an existing one.
3. **APIs & Services → Library**: search for **Google Drive API** and select **Enable**.

## Step 2: the OAuth consent screen

1. **APIs & Services → OAuth consent screen** (in newer consoles: **Google Auth Platform →
   Branding / Audience / Data access**).
2. User type: **External** (a personal Google account has no other choice).
3. App name `Loomcast`, your email as the support and developer contact.
4. Under **Data access** (scopes), add `.../auth/drive.file`, `openid`, `.../auth/userinfo.email`
   and `.../auth/userinfo.profile`. Add nothing else.
5. **Publish the app** (Audience → **Publish app**, status **In production**). While the app is in
   **Testing**, Google expires its refresh tokens after 7 days, and archiving would stop with
   "Google Drive needs reconnecting" every week.
6. If Google later shows "Google hasn't verified this app" during the sign-in, choose **Advanced →
   Go to Loomcast**: that screen is expected for an app only its owner uses.

## Step 3: the OAuth client and its redirect URIs

1. **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Application type: **Web application**, name `Loomcast Drive archive`.
3. **Authorized redirect URIs**, one per address you open Loomcast at:

   | Environment | Redirect URI |
   |---|---|
   | Production | `https://loomcast.prabhavalabs.com/api/drive/connect/callback` |
   | Local development | `http://localhost:5176/api/drive/connect/callback` |
   | A port forward (for example T3's) | `http://127.0.0.1:<port>/api/drive/connect/callback`, also listed in `GOOGLE_DRIVE_ALLOWED_ORIGINS` |

   The callback is always `<origin>/api/drive/connect/callback`, where `<origin>` is
   `GOOGLE_DRIVE_REDIRECT_BASE`, else `APP_ORIGIN`, else an origin from
   `GOOGLE_DRIVE_ALLOWED_ORIGINS` that the sign-in started from. Google refuses a sign-in whose
   redirect URI is not registered exactly (scheme, host, port and path).
4. Leave **Authorized JavaScript origins** empty; the browser never calls Google directly.
5. Select **Create** and copy the client ID and secret into the server's env file (step 4).

## Step 4: server settings

| Variable | Value |
|---|---|
| `GOOGLE_DRIVE_CLIENT_ID` | `<client-id>` (ends in `.apps.googleusercontent.com`) |
| `GOOGLE_DRIVE_CLIENT_SECRET` | `<client-secret>`; set together with the ID |
| `GOOGLE_DRIVE_REDIRECT_BASE` | Leave unset: it defaults to `APP_ORIGIN` |
| `GOOGLE_DRIVE_ALLOWED_ORIGINS` | Unset in production. Locally, extra origins such as `http://127.0.0.1:61234`, comma separated |

`LOOMCAST_ENCRYPTION_KEY` must be set, as it is for channels. Production: put the values in
`/opt/loomcast/env/api.env` (owner root, mode 0600) and redeploy (see [deploy.md](deploy.md)). Locally: put them in the
repository's `.env` and restart `pnpm dev`.

The API image installs `ffmpeg` for the archive thumbnails. When ffmpeg is missing (a local run
without it), archiving goes on without thumbnails and each run lists a `thumbnail_skipped`
warning.

## Environments and folders

Each environment has its own connection and its own folder, decided by the server's
`APP_ORIGIN`:

| Environment | Folder |
|---|---|
| Production (`https://loomcast.prabhavalabs.com`, `NODE_ENV=production`) | `VPS Backups/loomcast/` |
| Anything else, such as `http://localhost:5176` | `VPS Backups/loomcast-<host>/`, for example `VPS Backups/loomcast-localhost/` |

A server only uses the connection made on its own origin. The local database is a copy of
production, so it carries production's connection; the local server lists it as "Connected on
another environment (https://loomcast.prabhavalabs.com). Not used here." and never opens its
token. Connect Drive locally to archive from localhost. Before deleting anything in Drive,
Loomcast checks that the file sits inside the folder of the environment doing the delete.

Inside the folder, files go to `media/<workspace-slug>/<YYYY>/<YYYY-MM>/` and are named
`<YYYY-MM-DD>_<item-title>_<asset-id>.<ext>`, by the date of the post's last publish.

## What a run does

- Archiving is **off** until the owner turns on **Archive automatically every day**. **Run now**
  works either way.
- The daily run starts at the policy's UTC hour (03:00 by default, after the 02:30 database
  backup) and moves at most the policy's gigabytes per run.
- Only media of posts that were **published** (also after failed attempts) and went out at least
  the policy's days ago moves. Media of failed, missed or cancelled posts stays on the server,
  listed under **Kept on server**, until the owner archives or deletes it.
- Each file is streamed to Drive in chunks. The server object is deleted only after Drive reports
  the same MD5 and size, and only once every asset sharing that object is archived.
- The same run deletes the public transfer copies (`p/` in the public bucket) older than the
  policy's days (14 by default).

## Database backups

The same connection can hold encrypted copies of the nightly database backups in
`VPS Backups/loomcast/database/` (14 daily, 8 weekly). The backup service encrypts them with
the owner's age key and the api copies them; setup and restore are in
[backup-and-restore.md](backup-and-restore.md#copy-in-google-drive).

## Rollout

1. Deploy with the client settings in place. Archiving stays off.
2. On localhost: connect Drive in Settings → Storage & archive. Check that the card says
   **Connected** with `VPS Backups/loomcast-localhost/`. The local database has records but not
   the media objects, so the preview reports them as "in the records but not on this server" and a
   run skips them. Optionally run once to see the flow end to end on a test item.
3. On production: connect Drive, check the folder is `VPS Backups/loomcast/`, and read the preview
   ("Next run would archive …"). Narrow **Workspaces** to Cutaway first.
4. Select **Run now** and check **Archive runs**, the files in Drive, and an archived item's
   **Download** and **Restore**.
5. Turn on **Archive automatically every day**, then widen **Workspaces** once Cutaway looks right.

## Troubleshooting

| Seen | Cause and fix |
|---|---|
| "Not configured on this server." | `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET` are not both set, or the vault key is missing |
| Google shows `redirect_uri_mismatch` | The address you opened Loomcast at is not registered (step 3), or a port forward is missing from `GOOGLE_DRIVE_ALLOWED_ORIGINS` |
| `?drive_error=scope_missing` | The Drive box was unticked on Google's consent screen; connect again and leave it ticked |
| `?drive_error=no_refresh_token` | Remove Loomcast at <https://myaccount.google.com/permissions>, then connect again |
| `?drive_error=account_mismatch` | Archived files exist in another account's Drive; connect that account (Disconnect first to switch accounts) |
| "Google Drive needs reconnecting." | The refresh token was revoked or expired (an app left in Testing expires them after 7 days); select **Reconnect** |
| Runs list `md5_mismatch` | Drive's copy did not match; the file stayed on the server and the next run tries again |
| Runs list `object_missing` | The record has no object on this server (normal on a local copy of production) |
| Runs list `thumbnail_skipped` | ffmpeg is missing; the file was archived without a thumbnail |
| Database backups: "doesn't hand encrypted backups over yet" | `BACKUP_DRIVE=true` and `BACKUP_AGE_RECIPIENT` are not set in `backup.env`, or no backup ran since |
| Database backups: `checksum_mismatch` | The encrypted file on the server doesn't match `index.json` (a run in progress or a damaged file); the next check tries again |
| Database backups: `manifest_unreadable` | `drive/index.json` is not the backup service's list; take a backup again |
