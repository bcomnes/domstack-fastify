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

The page function receives the standard domstack params **plus** optional `request` and `reply`:

```js
// src/bookmarks/page.js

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

When `request`/`reply` are not used (pure static page), the page works identically to plain domstack — same function shape, just unused params.

The layout function signature is **unchanged** — layouts never receive request/reply, they just get `{ vars, scripts, styles, children, page, pages, workers }`. This keeps layouts reusable and context-free.

---

## Route Registration

Directory structure maps to routes exactly like domstack maps to filesystem output:

```
src/
  page.js              → GET /
  about/
    page.js            → GET /about
  bookmarks/
    page.js            → GET /bookmarks
  blog/
    page.js            → GET /blog
    _id/               → GET /blog/:id   (fastify-autoload convention)
      page.js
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

All pages currently go through the Fastify route handler on every request — simple and correct. Pages that don't use `request`/`reply` are functionally identical to domstack pages (they just ignore those params).

Future optimization: detect at startup if a page's default export never reads `request`/`reply` (or provide an explicit `export const dynamic = false` hint), and pre-render + cache those pages at startup, then serve from `@fastify/static`.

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

- `export const dynamic = false` on a JS page → pre-rendered at startup, written to `dest/`, no Fastify route registered
- Directory-index MD and HTML pages (`outputName === 'index.html'`) always pre-rendered (no request context available)
- Loose markdown pages (`notes.md` → `/notes` route) keep their Fastify route for clean URLs
- `buildStaticPages(dest, pages)` in `lib/build-pages/index.js` — runs in main thread alongside templates
- `initPages()` called once for both static pages and templates (consolidated from separate calls)
- Watch mode: `rebuildMainThread()` helper re-renders static pages + templates together on all rebuild types
- Test: `static-page/page.js` fixture with `dynamic = false`, verified written to `dest/static-page/index.html`

### Phase 5 — @fastify/static decoupled ✅ DONE

- Removed `@fastify/static` from plugin internals — callers register it themselves
- Moved from `dependencies` to `peerDependencies` (optional, `>=6`)
- Updated README usage example

### Phase 6 — Autoload-style hooks (future)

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

## Gap Analysis vs @domstack/static (as of Phase 4/5 completion)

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
| Static page pre-rendering (`dynamic = false`) | Pre-rendered at startup, written to `dest/` |
| `request` / `reply` context in page functions | New — primary addition over domstack |
| `@fastify/static` decoupled | Callers register it themselves; plugin is a peer dep |

### Not implemented (future / out of scope)

| Feature | Priority | Notes |
|---|---|---|
| **Autoload-style hooks** | Low | `.autohooks.js` for scoping Fastify hooks to route subtrees |
| **`build-copy` (`opts.copy`)** | Low | domstack supports copying additional directories; less relevant for server use case |

---

## Resolved Questions

1. **`fastify-plugin` wrapping** — Kept `fp()`. Both `@fastify/static` (point-of-view) and `fastify-autoload` (via `Symbol.for('skip-override')`) do the same. Official ecosystem convention.

2. **Route prefix** — Implemented as `prefix` option. Prepended to all page routes; static asset paths always at `/`.

3. **Markdown and HTML page `request`/`reply`** — Resolved: MD/HTML directory-index pages are pre-rendered as static files. Loose MD pages keep routes for clean URL serving.

4. **Loose markdown files** — Implemented and tested. `pagePathToRoute(path, outputName)` handles both cases. Loose MD pages get `/stem` routes; directory-index MD pages are pre-rendered.

5. **Template rendering** — Option (a) chosen: run at startup, write to `dest/`, served by `@fastify/static`.

6. **`@fastify/static` decoupling** — Removed from plugin. Callers register it themselves. Moved to optional `peerDependencies`.
