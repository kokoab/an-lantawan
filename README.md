# An Lantawan

Website of An Lantawan, the official student publication of Leyte Normal University. It covers the public site, the editors' admin, Sportsfest coverage, and Sumat (`/sumat`).

Built with Astro on Cloudflare Workers. Data lives in Cloudflare D1 (SQLite), and files live in R2. Everything runs on Cloudflare's free tier.

## Run it on your computer

You need Node.js 24 or newer.

```sh
npm install                 # also generates Cloudflare types
npm run db:migrate:local    # creates a local copy of the database with starting data
npm run dev                 # http://localhost:4321
```

## Before you push

```sh
npx biome check --write .   # format and lint
npx astro check             # type check
npm test                    # logic tests
npm run build
npm audit --omit=dev --audit-level=high   # known vulnerabilities in what ships
```

GitHub runs the same on every push to `main` and every pull request, as two separate jobs: `checks` (lint, types, tests, build) and `audit`. A new advisory can make `audit` fail without any code change, and it never hides the result of `checks`. `audit` only runs on those two events, so a new advisory shows up at the next push or pull request. For prompt warning, turn on Dependabot alerts (GitHub → Settings → Code security; a repository setting, not part of this repo's files).

## Dependencies

- Use `npm ci` for an exact copy of `package-lock.json`. Use `npm install` only when changing dependencies, and commit `package.json` and `package-lock.json` together.
- `npm install` runs `wrangler types`, which writes `worker-configuration.d.ts`. That file is generated and not committed. Run `npx wrangler types` again after changing bindings in `wrangler.jsonc`.
- `allowScripts` in `package.json` names the packages whose install scripts may run, by exact version (esbuild, workerd, fsevents). When an update changes one of those versions, run `npm install-scripts ls` and approve the new version, or that script is skipped with a warning.
- `overrides` in `package.json` forces patched versions where a package inside another one pins a vulnerable version. Remove each entry once its parent catches up, then run the audit above:

  | Override | Why | Remove when |
  |---|---|---|
  | `ws` ^8.23.4 | Both miniflare (inside wrangler) and `@cloudflare/vite-plugin` (inside the Cloudflare adapter) pin ws 8.23.1, which has denial-of-service issues | Both miniflare and `@cloudflare/vite-plugin` pin ws 8.23.4 or newer. Check with `npm explain ws` |
  | `css-select` ^7, `css-what` ^8.1 | svgo (inside Astro) uses css-select 6 and css-what 7, which pull in a vulnerable domutils | svgo accepts css-select 7 and css-what 8.1 |

- Dependabot opens update pull requests weekly. Merge one only when `checks` is green.

## Where things are

| Folder | What's in it |
|---|---|
| `src/core/` | Rules that don't need a database: medal tally, standings, brackets, publishing, uploads, form fields, Sumat checks. Each has a `.test.ts` beside it. |
| `src/core/settings.ts` | Every line of site copy editors can change, with its default |
| `src/db/schema/` | Database tables and how they relate |
| `src/db/queries/` | Reading and writing the database. `admin/` holds what only the admin uses. |
| `src/pages/` | One file per page or route. `src/pages/admin/` is the admin, `src/pages/api/` holds JSON endpoints. |
| `src/components/admin/` | Admin form parts. `editor/` is the story editor (Svelte and Tiptap). |
| `src/components/newsroom/` | Shared navigation, staff workspace, projects, plans, tickets and roles. |
| `migrations/` | Database changes, applied in order |

## Staff newsroom

See [ticket creation and monthly plans](docs/newsroom-planning.md) for field defaults, bulk creation and reminders.

Sign in at `/admin` to see **For you**. Open **All projects** to find a coverage board or an earlier year. Daily AL starts a new ticket sequence each August in Manila. The account menu includes the former dashboard under **Overview** at `/admin/overview`. Existing links to individual tools still work for people with the corresponding permissions.

1. Open **Plan** in a project. Edit rows in place, write notes above and below the table and select the drafts to turn into tickets. Use separate tabs for each topic. The plan retains the discussion, unconverted rows and version history.
2. Use **Board** for current assignments and **List → Backlog** for ideas. Use **Add ticket** in a column for quick entry or **Create ticket** for the full form. Only a title is required by default. Assignees get a reminder at 9 AM Manila time the day before an event starts, unless the project sets a different time.
3. Send work to **For review**. The current Editorial Board reviews by default. Add extra reviewers in project settings or on a ticket. Each check records who checked that version. There is no minimum check count. Return work to **To do** to notify the assignees.
4. Open a **Ready to publish** ticket and choose Facebook, the website or both. Preview the caption and photos before confirming. The newsroom saves the Facebook link on success. You can also finish in Meta Business Suite and record the link manually.

Super admins manage Drive and Facebook in **Account → Connections**. See the [connection guide](docs/newsroom-integrations.md) for redirect URIs, provider permissions and the encryption key. A connected Page can publish live from a local signed-in server.

Migration 0021 assigns Super admin to the active publication account, falling back to the first active editor by ID. Other existing active editors become Admin. Review these assignments in **People and roles** before rollout. New accounts start as Staffer. The public masthead and editing byline never grant permissions.

**Group by assignee** shows your assignments first, followed by teammates and unassigned work. Shared tickets appear in each assignee’s row. Staffers start in this view. EB members and admins see one board for everyone. Drag within a row to reorder or change status. Use the ticket editor to change assignees.

On **Calendar**, drag an unpublished ticket to a different day or use its reschedule button. This requires ticket editing access. Date ranges retain their length. Legacy posting times in Manila and review checks stay the same. Assignees receive a schedule update.

In **Project settings → Fields and templates**, choose default columns, adjust field options and set the reminder time. Section starts with the website categories. Output describes the format. Use a shared tag to connect independent tickets. Set a staff member’s position in **People and roles → Staff** when adding or editing their profile. Position describes their work and role controls their access.

See [Drive, website and Facebook setup](docs/newsroom-integrations.md), [phone installation and push reminders](docs/newsroom-push.md) and [local MCP setup](docs/newsroom-mcp.md) for configuration and verification.

## Editing the site

Open **Publishing** in the sidebar or the account menu on phones. The account menu also contains site administration tools. Your role determines which destinations appear.

| To change | Go to |
|---|---|
| Stories, letters, explainers, cartoons, the pinned homepage story | Stories |
| Photos and PDFs, their descriptions, credits and crop | Media library |
| Newsletters and special publications | Print issues |
| Writers, photographers, the editorial board | Account → Staff |
| Sumat messages, publishing them as letters | Sumat inbox |
| The Sumat question, opening and closing Sumat | Sumat prompts |
| Sportsfests, events, results, brackets, scores | Sportsfest |
| Tribu names, colours and logos | Sportsfest → Tribus |
| Site name, tagline, About page, page intros, Sumat wording | Site text |
| Sections and their descriptions | Sections |
| Header, menu panel and footer links | Menus |
| Old addresses that should lead somewhere new | Redirects |
| Who can sign in | Account → Editor accounts |
| Permissions and departments | People and roles |
| Homepage layout and banner | Website |
| Change history and undo | Account → Activity |

A scheduled story goes live at its set time. Staff can request access at `/admin/register` with a verified Google account. A Super admin checks the email and identity against the private roster under **People and roles → Access requests**, confirms the role, position and department, and approves the request. Sign-in at `/admin/signin` only works for active accounts. A matching name alone never grants access. While the Google sign-in app is in testing mode, also add them as a test user in Google Cloud.

Uploading a PDF in **Print issues** or **Media library** automatically prepares lightweight WebP pages (1,800 px on the long edge) for issues up to 48 pages. Keep the tab open while the pages are saved. The uploader also prepares lossless WebP tiles at 4,120 px and, when the browser and file size allow, 8,192 px. The reader selects one resolution for the visible area and combines neighbouring tiles into byte ranges. It requests the larger grid only when the screen needs more than 4,120 pixels along the zoomed page’s long edge.

Each resolution has a separate file per page. The index is saved last and only lists successfully uploaded files. Existing issues without the larger grid keep working. The original PDF remains available for downloads, longer issues and fallback when the previews are unavailable.

## Changing the database

1. Edit the tables in `src/db/schema/`.
2. Run `npm run db:generate`. This writes a new file in `migrations/`. Read it before committing.
3. Run `npm run db:migrate:local` to try it on your computer.
4. Commit. The deploy applies it to the live database.

Don't edit or delete a migration that has already been deployed. Write a new one instead.

## Deploying

### Newsroom domain

The same Worker serves `anlantawan.com`, `www.anlantawan.com` and `admin.anlantawan.com`. Wrangler manages all three [custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), including DNS and TLS. Keep the public domains in `wrangler.jsonc` when changing routes.

Before the first push to main, register [both Google redirect URIs](docs/newsroom-integrations.md#publication-drive) for the newsroom. Keep existing callbacks for the old sign-in links. Run `npm run build && npx wrangler deploy --dry-run` to check the bundle locally.

The deploy command below applies pending D1 migrations before publishing the Worker. For the initial newsroom rollout, check the role assignments from migration 0021. The connection key and web push credentials are optional for basic editing. Keep these in Worker secrets. For local Wrangler testing with a localhost Google callback, run `npx wrangler dev --local --infer-origin-from-routes=false` so Wrangler preserves the local origin.

After deployment, open `https://admin.anlantawan.com/` in a private window. It should lead to `/admin` and then sign-in. Check Google sign-in, draft autosave, preview, and the View the site link. Existing `/admin` links on the public host still work. Sessions and push permissions are per host, so editors sign in again and can enable notifications on the new host. If sign-in fails, use the existing public `/admin` URL while checking the callback configuration.

### Automatic deployments

Cloudflare builds and deploys every push to `main`. The build settings in the Cloudflare dashboard (Workers & Pages → an-lantawan → Settings → Build) are:

- Root directory: `/`
- Build command: `npm run build`
- Deploy command: `npx wrangler d1 migrations apply an-lantawan --remote && npx wrangler deploy`

Cloudflare builds each push by itself and does not wait for GitHub's checks, so a red check does not stop a deploy. Nothing in this repository can change that. Branch protection is a GitHub repository setting, and the build command is a Cloudflare dashboard setting, so the repository owner has to set both up outside the code:

1. GitHub → Settings → Branches (or Rules) → protect `main`: require a pull request and both the `checks` and `audit` jobs to pass before merging. Work then goes through pull requests instead of direct pushes. A new advisory then blocks merging until a dependency update or override fixes it.
2. Optional: change the Cloudflare build command to `npm test && npm run build`, so a failing test also stops the build.

Neither is set today.

## Security

- **Admin sign-in** is Google only. Nobody gets in unless their email is in the `editors` table and not archived. Archiving an editor signs them out everywhere straight away. Remembered sessions last 90 days and renew for another 90 days on the next request with fewer than 45 days left. The database stores only a hash of the session token.
- **Every page under `/admin` and every route under `/api/admin/`** needs a signed-in editor. `src/middleware.ts` enforces this, so a new admin page is protected without extra code.
- **Sumat** uses a hidden trap field, a minimum time on the page, Turnstile, a limit of 3 messages a minute per visitor, and 60 a minute overall.
- **Sign-in** is limited to 10 attempts a minute per visitor.
- **Every page** gets a Content-Security-Policy, so only this site's scripts run. Forms only accept posts from this site.
- **Secrets** (`GOOGLE_CLIENT_SECRET`, `TURNSTILE_SECRET`) are set with `npx wrangler secret put NAME`. Never commit them. Copy `.dev.vars.example` to `.dev.vars` for local work.
- **Turn on two-factor sign-in** for the Google, Cloudflare and GitHub accounts that own this site.

### Rules that keep the site free

- Stay on the **Workers Free** plan. Its daily request cap is what stops an attack from turning into a bill.
- Keep **public access off** on the R2 bucket. Files are served only through the site.
- Only signed-in editors can upload, and uploads have size limits.

### If something goes wrong

- **Bad deploy:** in the Cloudflare dashboard, open Workers & Pages → an-lantawan → Deployments and roll back to the previous version.
- **Bad data:** restore the database to any minute in the last 30 days with `npx wrangler d1 time-travel restore an-lantawan --timestamp=<time>`.
- **Lost or stolen account:** archive that editor in the admin, or delete their row in `editors` from the Cloudflare D1 console.
