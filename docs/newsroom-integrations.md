# Newsroom integrations

The workspace, ordinary ticket links and manual Facebook confirmation work without either provider. The Worker reads these optional bindings at request time. Keep credentials in Worker secrets and local development values in the ignored `.dev.vars`. Use separate test accounts and a separate root folder for each environment. Never put tokens in client code, URLs, screenshots or application logs.

## Connect from the newsroom

1. Apply migration 0024 to the intended D1 database. Generate a separate 32-byte key per environment with `openssl rand -hex 32` and store it as the `NEWSROOM_CONNECTION_KEY` Worker secret. Keep a protected backup. Losing the key requires reconnecting the accounts. Use HTTPS outside localhost.
2. Sign in as a Super admin and open **Account → Connections** at `/admin/connections`. Credentials entered here are encrypted with AES-GCM in D1. The browser receives connection status and public identifiers. The demo disables both providers. A connection configured with a Worker token takes precedence and can only be changed on the server.
3. Disconnecting removes the saved grant from the workspace. Revoke the app or token at the provider as well if access should end. Existing files and posts remain in place.

## Publication Drive

Enable the Drive API. In Google Cloud, open the web client and add the appropriate **Authorized redirect URIs**. Google returns the browser to the same site that started the request. Localhost refers to the device running the browser, so staff need the public site.

| Environment | Google sign-in and registration | Publication Drive consent |
| --- | --- | --- |
| Newsroom | `https://admin.anlantawan.com/auth/callback` | `https://admin.anlantawan.com/admin/connections` |
| Public Worker | `https://an-lantawan.anlantawan.workers.dev/auth/callback` | `https://an-lantawan.anlantawan.workers.dev/admin/connections` |
| Local signed-in server | `http://localhost:4323/auth/callback` | `http://localhost:4323/admin/connections` |

Each address must match exactly, including its port and path. Register both URLs for any new deployment domain. Adding a URI does not deploy the app. Drive uses the sign-in client by default. If you configure a dedicated `DRIVE_CLIENT_ID` and `DRIVE_CLIENT_SECRET` pair, put the Drive addresses on that client.

Choose **Connect Google Drive** and select the publication account shown on the screen. The separate consent asks for verified identity, offline access and `drive.file`. The app creates or reuses its tagged **An Lantawan Newsroom** folder in that account. Check folder sharing before uploading. Staff sign-in never grants access to their personal Drive.

### Recover a missing folder or Google Doc

Open **Files and links** on the ticket, or **Edit event** for an event folder. Opening these views checks the saved Drive item without changing it. Restore the original from Trash or correct its sharing first, then choose **Check again**. A temporary connection failure only offers a retry.

For an unavailable item, **Create replacement** requires confirmation. A new item starts empty. Existing file links stay on the ticket and existing ticket folders stay in place when an event folder changes. Repair a missing event folder before replacing a ticket folder inside it. A Google Doc can be repaired separately once the ticket folder is available. Replacing or relinking ticket work clears its review checks.

Editors with ticket management permission can also choose **Link existing**. Use an item the connected app can already access with `drive.file`. The folder must be inside the expected publication or event folder, and a Doc must be inside the ticket folder. The app verifies the item and marks it with a private Drive property. It never moves it or changes sharing. Published tickets are read-only.

### Optional server-managed Drive

| Worker binding | Value |
| --- | --- |
| `DRIVE_CLIENT_ID` | The publication integration’s Google OAuth web client ID |
| `DRIVE_CLIENT_SECRET` | Secret for the same client |
| `DRIVE_REFRESH_TOKEN` | Offline grant from the publication account for that client |
| `DRIVE_FOLDER_ID` | ID of the restricted parent folder, without a URL |

1. Enable the Google Drive API in the publication’s Google Cloud project. Use a dedicated web OAuth client with an approved redirect URI. Keep the app’s normal Google sign-in grant separate.
2. Have the publication account authorize [offline access](https://developers.google.com/identity/protocols/oauth2/web-server#offline). Prefer the [drive.file scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) with a parent folder created or explicitly selected for that app. A pasted ID alone does not grant file access. Save the refresh token from the server-side authorization code exchange. The Worker exchanges it at `https://oauth2.googleapis.com/token`.
3. Use a dedicated restricted folder where the publication account can create and download files. Review inherited access in Google Drive. Include only the people who should open originals. The integration never changes sharing or creates public links. Shared drives must allow the publication account to add content. Keep the same client and parent in service so existing app-private metadata stays accessible.
4. Set each binding using `npx wrangler secret put NAME` for the intended environment. The Drive status request checks for complete configuration. Actual requests check access and report provider failures. Revoke the offline grant and rotate the secrets if credentials are exposed.

[Drive API v3](https://developers.google.com/workspace/drive/api/guides/enable-shareddrives) calls use `https://www.googleapis.com/drive/v3/files`. The Worker creates a folder for the ticket and can [create a Google Doc in that folder](https://developers.google.com/workspace/docs/api/how-tos/documents). It uses [app-private properties](https://developers.google.com/workspace/drive/api/guides/properties) to find an existing folder, document or identical upload on retry. If Google returns ambiguous matches, check the files in Drive before retrying.

Working uploads accept JPEG, PNG, GIF, WebP, PDF, PSD, MP4, MOV, M4A, MP3 and WAV up to 20 MiB each. The server checks signatures and extensions, then sends bytes through a [resumable upload session](https://developers.google.com/workspace/drive/api/guides/manage-uploads#resumable) on `https://www.googleapis.com/upload/drive/v3/files`. For other formats and larger files, upload directly to the restricted folder and attach a link. Ordinary links cannot become website imports.

Ticket editors, publishers, assigned staff and named reviewers can use the app’s Drive actions on active projects. Other staff can see ordinary tickets without receiving restricted attachment names, folder links or previews. Opening originals still requires Google access. The app serves authenticated, uncached image previews only after checking the saved attachment, ticket folder, parent, [download capability](https://developers.google.com/workspace/drive/api/guides/manage-downloads), content type and original bytes. If an image was replaced in Drive, upload the approved revision through the ticket again.

### Images in tickets and comments

Use the image button, drag files into the editor or paste from the clipboard. Images appear at the cursor. Removing a saved image from the text keeps the original in Files and links. Each ticket description or comment accepts up to eight JPEG, PNG, GIF or WebP images of up to 10 MiB each. The app uploads them to the ticket’s Drive folder. If a transfer fails, retry it from the editor.

Images shared in comments stay in the discussion. They do not appear on board covers, clear review checks or become website import candidates. To use a discussion image as artwork, upload it to the ticket as a working file. Review the resulting version before publication.

## Website

The existing D1, private R2 `MEDIA` and `IMAGES` bindings serve the website. Search and publication require both Stories and Publish permissions. Media permission is required to import approved photos. No Drive credentials are needed for a story without imports.

An editor confirms a ready ticket with a linked draft. The usual editorial checks still apply. Use the story editor for scheduled, archived or already published content. A previously published linked article can be recorded after its live URL is verified. Opening Meta Business Suite does not mark the ticket published.

Select up to ten ticket images, each at most 10 MiB, and write a description for each. Optional captions can include photo credits. They appear after the existing story body. The cover, existing captions, byline, layout and Drive originals remain intact. The media library stores a web copy for each approved attachment and digest. [Conditional R2 writes](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/#r2putoptions) prevent overwrite. The [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) commits the story, image references, version history, activity and ticket URL together after checking both revisions. If another editor saves first, refresh and review before retrying. Previously imported copies may remain in the library and are reused on retry.

## Facebook Page

| Worker binding | Value |
| --- | --- |
| `FACEBOOK_PAGE_ID` | Numeric publication Page ID |
| `FACEBOOK_PAGE_ACCESS_TOKEN` | Page access token with the required read and publishing permissions |
| `FACEBOOK_GRAPH_VERSION` | Optional version such as `v27.0`, the default |

Use the publication’s Meta app to obtain a [Page access token](https://developers.facebook.com/docs/pages-api/getting-started/). Request `pages_show_list` for Page selection, `pages_read_engagement` for reading posts and `pages_manage_posts` for publishing. Check app review requirements, Page permissions and Graph version in Meta. Enter the numeric Page ID and Page token under **Connections → Facebook Page**, or use the server bindings above. Verification checks the Page identity and [published posts](https://developers.facebook.com/docs/graph-api/reference/page/published_posts/) without posting. It cannot prove write access.

Publishers can open a **Ready to publish** ticket, select Facebook, the website or both, edit the caption and preview up to ten ticket photos. Direct posting supports text with optional JPEG, PNG or GIF images up to 10 MiB each from Drive. Discussion images are excluded. Confirmation sends selected [photos](https://developers.facebook.com/docs/graph-api/reference/page/photos/) as temporary unpublished media and sends one [feed post](https://developers.facebook.com/docs/graph-api/reference/page/feed/). A successful send records its caption and URL and marks the ticket published. Connected accounts are live even when the app runs on localhost.

When both destinations are selected, the website publishes first. If Facebook fails, the website remains live. Retry only the missing destination. A timeout or ambiguous response blocks another automatic send. Check the Page before posting again and record the link manually. Opening Business Suite alone never changes the ticket status.

Publishers can review up to 25 posts. Matching article URLs, captions and times rank higher. The result never links a post automatically. Use the manual URL field for unsupported [post types](https://developers.facebook.com/docs/graph-api/reference/page-post/), missing access or provider errors. Confirm the posting time in Manila only after the post goes live.

## Verification

Run `npm test -- src/lib/newsroom-integrations src/db/queries/admin/newsroom.test.ts src/lib/story-save.test.ts src/core/media.test.ts`. The tests use real migrations in a disposable in-memory database, mocked network calls and a fake R2 binding. They need no credentials. Before production use, verify folder inheritance, document ownership, preview access, upload retries, a test article on a private staging site, Page suggestions and a confirmed post to a designated test Page with authorized test accounts. The offline suite does not exercise live provider accounts.
