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
| `migrations/` | Database changes, applied in order |

## Editing the site

Everything on the public site is edited at `/admin`:

| To change | Go to |
|---|---|
| Stories, letters, explainers, cartoons, the pinned homepage story | Stories |
| Photos and PDFs, their descriptions, credits and crop | Photos and files |
| Newsletters and special publications | Print issues |
| Writers, photographers, the editorial board | People |
| Sumat messages, publishing them as letters | Sumat inbox |
| The Sumat question, opening and closing Sumat | Sumat prompts |
| Sportsfests, events, results, brackets, scores | Sportsfests |
| Tribu names, colours and logos | Tribus |
| Site name, tagline, About page, page intros, Sumat wording | Site text |
| Sections and their descriptions | Sections |
| Header, menu panel and footer links | Menus |
| Old addresses that should lead somewhere new | Redirects |
| Who can sign in | Editors |

A story scheduled for later goes live by itself at its time; nothing needs to run. To give someone admin access, add their Google email under Editors. While the Google sign-in app is in testing mode, also add them as a test user in Google Cloud.

Uploading a PDF in **Print issues** or **Photos and files** automatically prepares lightweight WebP pages (1,800 px on the long edge) for issues up to 48 pages. Keep the tab open while the pages are saved. The uploader also prepares lossless WebP tiles at 4,120 px and, when the browser and file size allow, 8,192 px. The reader selects one resolution for the visible area and combines neighbouring tiles into byte ranges. It requests the larger grid only when the screen needs more than 4,120 pixels along the zoomed page’s long edge.

Each resolution has a separate file per page. The index is saved last and only lists successfully uploaded files. Existing issues without the larger grid keep working. The original PDF remains available for downloads, longer issues and fallback when the previews are unavailable.

## Changing the database

1. Edit the tables in `src/db/schema/`.
2. Run `npm run db:generate`. This writes a new file in `migrations/`. Read it before committing.
3. Run `npm run db:migrate:local` to try it on your computer.
4. Commit. The deploy applies it to the live database.

Don't edit or delete a migration that has already been deployed. Write a new one instead.

## Deploying

Cloudflare builds and deploys every push to `main`. The build settings in the Cloudflare dashboard (Workers & Pages → an-lantawan → Settings → Build) are:

- Root directory: `/`
- Build command: `npm run build`
- Deploy command: `npx wrangler d1 migrations apply an-lantawan --remote && npx wrangler deploy`

Cloudflare builds each push by itself and does not wait for GitHub's checks, so a red check does not stop a deploy. Nothing in this repository can change that. Branch protection is a GitHub repository setting, and the build command is a Cloudflare dashboard setting, so the repository owner has to set both up outside the code:

1. GitHub → Settings → Branches (or Rules) → protect `main`: require a pull request and both the `checks` and `audit` jobs to pass before merging. Work then goes through pull requests instead of direct pushes. A new advisory then blocks merging until a dependency update or override fixes it.
2. Optional: change the Cloudflare build command to `npm test && npm run build`, so a failing test also stops the build.

Neither is set today.

## Security

- **Admin sign-in** is Google only. Nobody gets in unless their email is in the `editors` table and not archived. Archiving an editor signs them out everywhere straight away. Sessions last 30 days and are stored only as a hash.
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
