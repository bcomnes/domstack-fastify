# @domstack/fastify — Initial Design Plan

## Goal

A Fastify plugin that brings the domstack page/layout/variable-cascade system into a Fastify server. No separate build step — the plugin owns everything: esbuild bundling for client JS/CSS, page discovery, variable cascade, server-side rendering, static file serving, and watch/HMR.

---

## Core Concepts

### The problem with current domstack + fastify

In `breadcrum.net` today:
- `domstack` does a build-time pass: discovers pages, runs esbuild, renders HTML to `public/`
- Fastify serves `public/` as static files via `@fastify/static`
- Dynamic content requires a full separate API route under `/api/`

This means pages can't access `request`/`reply` — they're pure static. To show user-specific content (e.g. a logged-in user's bookmarks page), you need client-side JS to hit an API endpoint.

### What `@domstack/fastify` enables

Pages get access to the full Fastify request context **and** the domstack variable cascade. A single `page.js` can render server-side with real data from a DB or auth context, while still using layouts, styles, and the global variable system.

---

## Plugin API

```js
import domstackFastify from '@domstack/fastify'

fastify.register(domstackFastify, {
  src: './client',    // source directory (like domstack --src)
  dest: './public',   // output directory for client bundles + static assets
})
```

Internally the plugin:
1. Runs `identifyPages(src)` to discover the page tree
2. Runs esbuild to bundle `client.js`, `style.css`, layout clients, global client/style
3. Copies static assets (images, fonts, etc.) from `src` to `dest`
4. Resolves `global.vars.js` → builds `globalVars`
5. For each page, resolves `page.vars.js` + builder vars → builds `pageVars`
6. Runs `global.data.js` with all initialized `PageData` objects
7. Registers a Fastify `GET` route for each page based on directory structure
8. Registers `@fastify/static` to serve `dest/` (for the bundled client assets)
9. In watch mode, hooks chokidar to rebuild on file changes

---

## Page Function API (Option B — implemented)

`page.route.js` files are dynamic server-rendered pages. The default export receives the standard domstack params **plus** `request` and `reply`:

```js
// src/bookmarks/page.route.js

export const vars = { title: 'Bookmarks', layout: 'root' }

export default async function ({ vars, scripts, styles, page, pages, request, reply }) {
  const user = request.user  // set by a fastify hook
  const bookmarks = await fetchBookmarks(user.id)

  return html`
    <ul>
      ${bookmarks.map(b => html`<li><a href=${b.url}>${b.title}</a></li>`)}
    </ul>
  `
}
```

`page.js` files are always static — pre-rendered at startup, written to `dest/`, and served as static files. They never receive `request`/`reply`.

The layout function signature is **unchanged** — layouts never receive request/reply, they just get `{ vars, scripts, styles, children, page, pages, workers }`. This keeps layouts reusable and context-free.

---

## Route Registration

Dynamic server-rendered pages use the `page.route.js` filename (following domstack's two-segment naming convention: `page.vars.js`, `*.layout.js`, `*.template.js`, etc.). Static `page.js` files are pre-rendered at startup and served as static files — they never become Fastify routes.

```
src/
  page.route.js        → GET /           (dynamic, request context available)
  about/
    page.js            → pre-rendered static /about/index.html
  bookmarks/
    page.route.js      → GET /bookmarks  (dynamic, can read request.user etc.)
  blog/
    page.js            → pre-rendered static /blog/index.html
    _id/               → GET /blog/:id   (fastify-autoload convention)
      page.route.js
```

Route param directories use the `_name` convention (same as fastify-autoload with `routeParams: true`), where `_id` becomes `:id`.

Each registered route:
1. Calls `pageData.renderFullPage({ pages, request, reply })` — extended version that threads request/reply through to the page function call
2. Sets `reply.type('text/html').send(html)`

---

## Variable Cascade (unchanged from domstack)

Priority order (lowest → highest):

1. **Default vars** — `{ layout: 'root', siteName: 'domstack' }`
2. **`global.vars.js`** — site-wide, resolved once at plugin startup
3. **`global.data.js`** — post-init aggregation (receives all PageData, returns object stamped onto every page)
4. **`page.vars.js`** — per-page static vars
5. **Builder vars** — extracted from `export const vars = {...}` in `page.js`, or frontmatter in `page.md`

No request-time vars are injected into the cascade — that's what `request`/`reply` params are for. The cascade remains static/startup-time; dynamic data comes from the request context directly in the page function.

---

## Static Pages

`page.js` (and `page.md`, `page.html`) files are always pre-rendered at startup, written to `dest/`, and served as static files via `@fastify/static`. No Fastify route is registered for them.

`page.route.js` files always become Fastify GET routes and are rendered on every request with full `request`/`reply` context.

---

## esbuild

The plugin runs esbuild at startup, bundling:
- `global.client.{js,ts}` → `dest/.../global.client-[hash].js`
- `global.css` → `dest/.../global-[hash].css`
- Per-page `client.{js,ts}` → `dest/{pagePath}/client-[hash].js`
- Per-page `style.css` → `dest/{pagePath}/style-[hash].css`
- Per-layout `{name}.layout.client.js` → hashed output
- Per-layout `{name}.layout.css` → hashed output

In watch mode: stable (unhashed) filenames so the output map never changes between rebuilds.

Output filenames are content-hashed in production. The `scripts` and `styles` arrays passed to page/layout functions contain the URL paths to these built assets.

Static non-JS/CSS assets (images, fonts, etc.) are copied to `dest/` as-is via `cpx2`.

`dest/` is served via `@fastify/static` with `index: false` (routes handle HTML, static only serves bundles/assets).

---

## Implementation Phases

### Phase 1 — Core wiring ✅ DONE

**Implemented:**
- `lib/identify-pages.js` — page/layout/template/global file discovery (copied from domstack)
- `lib/build-pages/resolve-vars.js` — var resolution (copied)
- `lib/build-pages/page-data.js` — PageData class extended: `renderInnerPage()` and `renderFullPage()` accept and thread `{ request, reply }` to the page function
- `lib/build-pages/index.js` — `initPages()`: initializes all PageData (var cascade, layout resolution) without writing to disk
- `lib/build-pages/page-builders/` — js/md/html builders (copied; js builder unchanged since extra params are just ignored by md/html)
- `lib/build-esbuild/index.js` — esbuild pipeline (adapted from domstack)
- `lib/build-static/index.js` — cpx2 static copy (copied)
- `lib/defaults/` — default layout/style/client/vars (copied)
- `lib/helpers/` — has-ts, key-by, dom-stack-warning, dom-stack-error, ensure-dest (copied)
- `index.js` — the fastify plugin: discovery → esbuild → static copy → initPages → route registration → @fastify/static
- Tests passing: root page, about page, request context available in page function

**Dependencies added:**
`@fastify/static`, `async-folder-walker`, `cpx2`, `esbuild`, `fastify-plugin`, `handlebars`, `htm`, `js-yaml`, `markdown-it` + plugins, `p-map`, `preact`, `preact-render-to-string`, `pretty`

### Phase 2 — Watch mode + worker thread ESM isolation ✅ DONE

**Implemented:**
- `lib/build-pages/render-worker.js` — worker thread that runs `initPages()` once with an isolated ESM module cache, then renders pages on demand via message protocol
- `RenderWorker` class in `index.js` — wraps the worker thread, handles concurrent per-request renders via unique IDs, terminates and respawns on file changes
- Chokidar watcher on `src/` with smart rebuild decisions:
  - `global.vars.*` / `esbuild.settings.*` → full rebuild (re-identify pages, restart esbuild, respawn worker)
  - `global.data.*` / page files / layout files → page rebuild (respawn worker — ESM cache busted)
  - esbuild entry points (client bundles, stylesheets) → esbuild handles automatically
- esbuild watch context (`buildEsbuildWatch`) wired up for watch mode
- All 4 tests passing (3 basic + watch mode respawn test)

**Key architectural note:** ESM cache isolation is achieved by running `initPages()` in a worker thread. When a page file changes, we `terminate()` the old worker and `new RenderWorker()` to spawn a fresh one — all modules are re-imported with a clean cache. This is the same strategy domstack uses for its build worker, adapted for the per-request rendering use case.

**Watch mode test gotcha:** On macOS, FSEvents can deliver file-creation events with a short delay (~100ms). Tests must `await sleep(100)` after writing fixture files and before starting the plugin, otherwise chokidar sees the newly-created files as "added" after ready and triggers a spurious rebuild that terminates the worker.

### Phase 3 — Templates + Route fixes ✅ DONE

### Phase 4 — Static page pre-rendering ✅ DONE

- `page.js` (type `'js'`) → always pre-rendered at startup, written to `dest/`, no Fastify route registered
- `page.route.js` (type `'route'`) → always a Fastify GET route, rendered per-request with `request`/`reply`
- Directory-index MD and HTML pages (`outputName === 'index.html'`) always pre-rendered (no request context available)
- Loose markdown pages (`notes.md` → `/notes` route) keep their Fastify route for clean URLs
- `buildStaticPages(dest, pages)` in `lib/build-pages/index.js` — runs in main thread alongside templates
- `initPages()` called once for both static pages and templates (consolidated from separate calls)
- Watch mode: `rebuildMainThread()` helper re-renders static pages + templates together on all rebuild types
- `isStaticPage()` is now sync — type-based check, no `import()` needed
- `export const dynamic = false` removed — filename is the signal

### Phase 5 — @fastify/static decoupled ✅ DONE

- Removed `@fastify/static` from plugin internals — callers register it themselves
- Moved from `dependencies` to `peerDependencies` (optional, `>=6`)
- Updated README usage example

### Phase 6 — Bugfixes, type safety, and test coverage ✅ DONE

**Bugfixes:**
- `index.js` `handleAddUnlink`: was calling undefined `rebuildTemplates()` — fixed to use `rebuildMainThread()` and `templateOnlyRebuild()`
- `template-builder.js`: ESM import cache was not busted on watch rebuilds; fixed with `?t=${Date.now()}` cache-busting query (same technique as the worker thread, but for the main-thread template path)

**TypeScript / JSDoc type fixes (10 files):**
- `lib/identify-pages.js` — Added exported `@typedef SiteData` (return type of `identifyPages`) + `@returns` annotation
- `lib/build-static/index.js` — Replaced invalid `../builder.js` imports with inline `@typedef`s
- `lib/helpers/ensure-dest.js` — Fixed `SiteData` import to `../identify-pages.js`
- `lib/defaults/default.root.layout.js` — Fixed `LayoutFunction` import from `../../index.js` → `../build-pages/page-data.js`
- `lib/build-pages/render-worker.js` — Typed `port` variable after null guard; cast `request` and `errors[0]` where needed
- `lib/build-pages/page-data.js` — Cast `pages` arg to `any` to avoid dual-module-hazard when `.d.ts` files co-exist; `@ts-ignore` on `children` arg
- `lib/build-pages/index.js` — Added `globalVars: {}` to early error return to satisfy `InitPagesResult` typedef
- `lib/build-pages/page-builders/template-builder.js` — Removed spurious `params.src` from JSDoc
- `lib/build-esbuild/index.js` — Typed `opts` properly; fixed `opts ?? null` passthrough; `@ts-ignore` for `markdown-it-footnote`
- `index.js` — Typed `segment`, `changedPath` (×2), and watcher error handler; fixed watcher error handler to handle `unknown` type
- `index.test.js` — Wrapped `res.headers['content-type']` in `String()` to handle `string | string[] | undefined`
- Test fixtures — Added `/** @type {any} */` to destructured params

**tsconfig fixes:**
- `tsconfig.json` — Added `"**/*.d.ts"` to `exclude` to prevent the dual-module-hazard when generated declarations co-exist with source
- `declaration.tsconfig.json` — Added `"test/**"` to `exclude` to prevent declaration files from being generated inside test fixtures

**Package improvements:**
- `package.json` description updated from "WIP - nothing to see here"
- Added `fastify` as a peer dependency (`>=5`)

**New tests (3 added, total now 10):**
- Route params: `blog/_id/page.js` fixture → `/blog/:id` route; verifies `request.params.id` is populated correctly
- Watch mode: `global.vars.js` change → full rebuild; verifies updated site vars appear in response
- Watch mode: `*.template.js` change → template rebuild; verifies updated template output is written to `dest/`

### Phase 7 — Autoload-style hooks (future)

- `.autohooks.js` files in the page directory tree
- Scope Fastify hooks (auth, rate limiting, etc.) to route subtrees
- e.g. `src/admin/.autohooks.js` → auth hook scoped to all `/admin/**` routes

---

### Phase 3 details

**Templates:**
- Copied `lib/build-pages/page-builders/template-builder.js` from domstack (verbatim)
- Added `buildTemplates(dest, siteData, globalVars, pages)` to `lib/build-pages/index.js`
- Templates run in the main thread at startup (and on watch rebuilds), write output to `dest/`, served by `@fastify/static`
- Watch rebuild strategy: `*.template.*` change → `templateOnlyRebuild`; page/global.data changes → `pageRebuild` (which also rebuilds templates); full rebuild also rebuilds templates
- Test: `sitemap.template.js` fixture in `test/fixtures/basic/src/`, verified file written to `dest/` and served via inject

**Loose markdown routing fix:**
- `pagePathToRoute(path, outputName)` now handles both directory-index pages (`outputName === 'index.html'`) and loose markdown (`notes.md` → route `/notes`)
- Fixed page lookup in render worker: now uses `pageInfo.pageFile.filepath` (unique) instead of `pageInfo.path` (not unique — multiple pages in same dir share it)
- Test: `notes.md` fixture, verified route `/notes` returns HTML

**Route prefix option:**
- `prefix` option prepended to all page routes
- Static assets always served from `/` (correct — esbuild output paths are absolute)
- `routePrefix` stripped of trailing slash for clean concatenation

**Tests (7 total, all passing):**
1. root page returns HTML
2. about page returns HTML
3. request context available in page function
4. loose markdown file served at stem route
5. template built and served as static file
6. static page (`dynamic = false`) pre-rendered and served as static file
7. watch mode — render worker respawns on page file change

---

## Gap Analysis vs @domstack/static (as of Phase 6 completion)

### Implemented (full parity + server additions)

| Feature | Notes |
|---|---|
| JS/TS/MD/HTML page builders | All 3 builder types fully functional |
| Variable cascade (default → global → page.vars → builder vars) | Identical logic |
| `global.data.js` | Runs after `initPages()`, stamps vars onto all pages |
| Layouts (custom + default root layout) | Full support |
| Per-page `client.js` / `style.css` | esbuild bundles, hashed output |
| Global client / global style | Same |
| Layout client / layout style | Same |
| Web worker bundles (`*.worker.js`) | Identified by esbuild, bundled |
| `markdown-it.settings.js` | Supported |
| `esbuild.settings.js` | Supported |
| Loose markdown pages (`foo.md` → `/foo` route) | Identified by `identifyPages`, routed correctly |
| Draft pages (`.draft.` suffix, `buildDrafts` option) | Supported |
| Static asset copy (non-JS/CSS/HTML via cpx2) | `buildStatic` runs at startup |
| Watch mode with smart rebuilds | Chokidar + esbuild watch context |
| ESM cache busting via worker thread respawn | Core of the watch mode strategy |
| Templates (`*.template.js`) | Run at startup, write to `dest/`, re-run on watch |
| Route prefix option | `prefix` option prepended to all page routes |
| Static page pre-rendering (`page.js`) | Pre-rendered at startup, written to `dest/` |
| Dynamic route pages (`page.route.js`) | Registered as Fastify GET routes, rendered per-request |
| `request` / `reply` context in page functions | New — primary addition over domstack |
| `@fastify/static` decoupled | Callers register it themselves; plugin is a peer dep |

### Not implemented (future / out of scope)

| Feature | Priority | Notes |
|---|---|---|
| **Autoload-style hooks** | Low | `.autohooks.js` for scoping Fastify hooks to route subtrees |
| **`build-copy` (`opts.copy`)** | Low | domstack supports copying additional directories; less relevant for server use case |

---

## Phase 8 — Integration into breadcrum.net ✅ DONE

The plugin is feature-complete and tested. Integrated into `breadcrum.net` as a real-world consumer.

**Integration checklist:**
1. ✅ Added `@domstack/fastify` as a `file:` dependency in `breadcrum.net/packages/web/package.json`
2. ✅ Removed `build:domstack`, `watch:domstack`, `domstack-watch` scripts; `build` now just runs `clean`
3. ✅ Registered the plugin in `plugins/domstack.js` with `src: client/`, `dest: public/`, `watch: ENV !== 'production'`
4. ✅ `@fastify/static` already registered separately in `plugins/static.js` — no change needed
5. ✅ No pages needed porting — all 37 page.js files are sync client-side component wrappers and will be pre-rendered as static pages; dynamic pages use `page.route.js`
6. ✅ All pages render correctly — `page.js` files pre-rendered as static; `tsc` and `eslint` both pass clean. Dynamic `page.route.js` pages are future work.
7. ✅ `public/` is already in root `.gitignore` — no pre-built assets in the repo

**Key compatibility finding:** All `@domstack/static` page/layout conventions (file names, variable cascade, `browser` export, `esbuild.settings.js`) are 100% compatible with `domstack-fastify` — existing `page.js` files are pre-rendered as static files with no changes needed. Growth path: add a `page.route.js` alongside any `page.js` when a page needs server-side request context, and import `RoutePageFunction` from `domstack-fastify` for types.

## Phase 9 — Dynamic request context tests with json-schema-to-ts ✅ DONE

Add test cases that verify dynamic values (query params, route params, headers) flow correctly into page functions, with schema validation using `json-schema-to-ts` so the test request data is typed end-to-end.

**Approach:**
- Add `json-schema-to-ts` to devDependencies in domstack-fastify
- Add new fixtures under `test/fixtures/basic/src/` that read from `request.query`, `request.params`, and `request.headers`
- Write 3 new tests:
  1. **Query string** — page reads `request.query.name`, test injects `?name=Alice`, schema validates query with `json-schema-to-ts`, rendered HTML contains `Alice`
  2. **Route params with schema** — extends the existing `_id` param test; schema validates `:id` param shape, test asserts the value renders
  3. **Request headers** — page reads a custom request header, rendered HTML reflects its value

**Key insight:** `domstack-fastify` registers Fastify routes internally. The `json-schema-to-ts` typing applies to the test's `fastify.inject()` call — the schemas live in the fixture page files (exported as a named `schema` export picked up by the plugin) or are validated in the test via a typed inject helper. This validates the full pipeline: typed request → serialized `RequestData` → worker thread → page function → HTML output.

## Phase 10 — Per-page Fastify route options ✅ DONE

### Goal

Allow page files to export a named export (`routeOptions`) that customizes the Fastify route options object for that specific page. This is analogous to how `esbuild.settings.js` lets you customize esbuild config globally — but scoped to a single page's route registration.

### Use cases

- Add `config` values visible to Fastify hooks (e.g. `{ config: { auth: false } }`)
- Apply route `constraints` (e.g. restrict a page to a specific host or version)
- Attach `onSend` / `preSerialization` / `preHandler` hooks to one page's route
- Customize `logLevel` or `exposeHeadRoute` for a single route
- Override `errorHandler` for a specific page

### Convention — where the export lives

The `routeOptions` export lives in `page.route.js`. It should be there because:
1. `schema` is already exported from `page.route.js` — these are both route-registration-time concerns
2. `page.vars.js` is a static-vars file; mixing runtime Fastify config there would be surprising
3. Keeps everything route-related in one place

### Shape of the export

A **function** that receives the currently-built route options and returns the merged/modified options — same pattern as `esbuild.settings.js`:

```js
// src/admin/page.route.js

/**
 * @import { RouteShorthandOptions } from 'fastify'
 */

/** @param {RouteShorthandOptions} options */
export function routeOptions(options) {
  return {
    ...options,
    config: { auth: true, role: 'admin' },
    constraints: { host: 'admin.example.com' },
  }
}
```

Why a function and not a plain object?
- Lets the page see what domstack already put on the route options (the `schema` export, for instance) before extending it
- Follows the established `esbuild.settings.js` pattern: `(settings) => settings`
- Avoids deep-merge ambiguity — the page function decides exactly what to return
- Can be async if needed

### What `options` contains when the function is called

The plugin builds a base route options object before calling `routeOptions()`:

```js
{
  schema: routeSchema,  // from the `schema` export (if any)
}
```

The `routeOptions` function receives this and can extend, override, or replace any field. The return value is spread into `fastify.get(route, returnValue, handler)`.

### What can be customized

All standard Fastify route option fields are available, with the exception of:
- `url` — always set by domstack from the directory structure
- `method` — always `GET` (domstack pages are read-only)
- `handler` — always the domstack render handler

Everything else in [`RouteOptions`](https://fastify.dev/docs/latest/Reference/Routes/#routes-options) is fair game: `schema`, `config`, `constraints`, `onRequest`, `preHandler`, `onSend`, `preSerialization`, `logLevel`, `exposeHeadRoute`, `errorHandler`, etc.

Note: if `routeOptions` is exported alongside `schema`, the `schema` from `routeOptions`'s return value wins (the base object already has it, so the page can override it, extend it, or keep it as-is).

### Implementation plan

**1. Read `routeOptions` export in `index.js` route registration loop (already imports the page module for `schema`)** ✅ DONE

```js
// In the route registration loop in index.js:

let baseOptions = {}
if (pageInfo.type === 'route') {
  const pageModule = await import(pageFilepath)

  if (pageModule.schema && typeof pageModule.schema === 'object') {
    baseOptions.schema = pageModule.schema
  }

  if (typeof pageModule.routeOptions === 'function') {
    baseOptions = await pageModule.routeOptions(baseOptions) ?? baseOptions
  }
}
```

**2. Pass the merged options object to `fastify.get()`** ✅ DONE

```js
if (Object.keys(baseOptions).length > 0) {
  fastify.get(route, baseOptions, handler)
} else {
  fastify.get(route, handler)
}
```

This replaces the current `if (routeSchema) / else` branch with a single unified path.

**3. TypeScript/JSDoc types** ✅ DONE

Exported `RouteOptionsHook` from `index.d.ts` using `RouteShorthandOptions` (the correct Fastify type for route options passed to `fastify.get()`):

```ts
import type { RouteShorthandOptions } from 'fastify'

export type RouteOptionsHook = (options: RouteShorthandOptions) => RouteShorthandOptions | Promise<RouteShorthandOptions>
```

**4. Watch mode — no changes needed** ✅ DONE (no changes required)

`routeOptions` is read at startup during route registration. Routes are not re-registered on file changes (only the render worker respawns). This is consistent with how `schema` works today — if you change `schema` or `routeOptions` in a page file, you need to restart the server. This is acceptable: route-level Fastify config is startup-time config, not request-time config.

If future demand exists for hot-reloading route options, it would require de-registering and re-registering routes on rebuild — a more complex change tracked separately.

**5. Tests** ✅ DONE

Added two new tests (16 total, all passing):

- **`src/config-page/page.route.js`** — exports `routeOptions` with an `onSend` hook that adds `x-domstack-test: route-options-work` header.
  Test: inject GET `/config-page`, assert `res.headers['x-domstack-test'] === 'route-options-work'`.

- **Schema + baseOptions path coverage** — uses existing `greet/page.route.js` (which has `schema` but no `routeOptions`). Verifies the unified `baseOptions` path works for schema-only pages: valid query renders, missing required field returns 400.

**6. Documentation update** ✅ DONE

Added "Per-page route options" section to `README.md` with examples for `config`, `constraints`, and `onSend` hook patterns.

### File changes

| File | Change |
|---|---|
| `index.js` | ✅ Replace `routeSchema` logic with `baseOptions`; call `routeOptions(baseOptions)` if exported |
| `index.d.ts` | ✅ Export `RouteOptionsHook` type |
| `test/fixtures/basic/src/config-page/page.route.js` | ✅ New fixture with `routeOptions` (onSend hook) |
| `index.test.js` | ✅ 2 new tests (16 total, all passing) |
| `README.md` | ✅ Document `routeOptions` convention |

---

## Next: Real-world server-rendered pages

With the integration complete and all static pages working, the next iteration is to actually use the server-side capability — converting one or more pages to render with real request context (auth, DB data) instead of shipping empty shells that fetch client-side.

**Candidates:**
- `bookmarks/page.route.js` — new file alongside existing `page.js`; SSRs the bookmark list with DB data from `request`
- `episodes/page.route.js` — same pattern
- Any new dynamic pages use `page.route.js` from day one and import `RoutePageFunction` from `domstack-fastify`

---

## Resolved Questions

1. **`fastify-plugin` wrapping** — Kept `fp()`. Both `@fastify/static` (point-of-view) and `fastify-autoload` (via `Symbol.for('skip-override')`) do the same. Official ecosystem convention.

2. **Route prefix** — Implemented as `prefix` option. Prepended to all page routes; static asset paths always at `/`.

3. **Markdown and HTML page `request`/`reply`** — Resolved: MD/HTML directory-index pages are pre-rendered as static files. Loose MD pages keep routes for clean URL serving.

4. **Loose markdown files** — Implemented and tested. `pagePathToRoute(path, outputName)` handles both cases. Loose MD pages get `/stem` routes; directory-index MD pages are pre-rendered.

5. **Template rendering** — Option (a) chosen: run at startup, write to `dest/`, served by `@fastify/static`.

6. **`@fastify/static` decoupling** — Removed from plugin. Callers register it themselves. Moved to optional `peerDependencies`.

7. **Dynamic page filename convention** — `page.route.js` is the dedicated filename for dynamic server-rendered Fastify routes. Follows the established two-segment naming convention (`page.vars.js`, `*.layout.js`, `*.template.js`). `page.js` is always static — pre-rendered at startup. Replaces the earlier `export const dynamic = false` opt-out mechanism. `isStaticPage()` is now a sync type-check, no runtime `import()` needed.
