# @domstack/fastify — Initial Design Plan

## Goal

A Fastify plugin that brings the domstack page/layout/variable-cascade system into a Fastify server. No separate build step — the plugin owns everything: esbuild bundling for client JS/CSS, page discovery, variable cascade, server-side rendering, static file serving, and (eventually) watch/HMR.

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
3. Resolves `global.vars.js` → builds `globalVars`
4. For each page, resolves `page.vars.js` + builder vars → builds `pageVars`
5. Runs `global.data.js` with all initialized `PageData` objects
6. Registers a Fastify `GET` route for each page based on directory structure
7. Registers `@fastify/static` to serve `dest/` (for the bundled client assets)
8. In watch mode, hooks chokidar to rebuild on file changes

---

## Page Function API (Option B)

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

No request-time vars are injected into the cascade — that's what `request`/`reply` params are for. The cascade remains static/build-time; dynamic data comes from the request context directly in the page function.

---

## Static Pages

Pages that don't use `request`/`reply` are functionally identical to domstack pages. In production mode, the plugin could optionally pre-render these to disk on startup (or on first request with caching), then serve them as static files. In an initial implementation, all pages just go through the route handler — simple and correct.

Future optimization: detect at startup if a page's default export never reads `request`/`reply` (or provide an explicit `export const dynamic = false` hint), and pre-render + cache those pages.

---

## Watch Mode

In watch mode the plugin:
1. Uses chokidar to watch `src/`
2. Follows the same smart-rebuild decision tree as domstack's watch mode:
   - `global.vars.*` change → re-resolve globalVars, re-init all PageData, re-register routes (or just re-render on next request)
   - `page.vars.*` change → re-init that PageData
   - Layout file change → re-import layout, re-init pages using it
   - `global.data.*` change → re-run global data, update all PageData
   - `client.js` / `style.css` / layout client → trigger esbuild rebuild
3. Since routes are live (not pre-rendered), most changes just require re-importing modules and updating the in-memory PageData — no file writes needed except for client bundles

---

## esbuild

The plugin runs esbuild in the same way domstack does, bundling:
- `global.client.{js,ts}` → `dest/globals/global.client.js` (or similar)
- `global.css` → `dest/globals/global.css`
- Per-page `client.{js,ts}` → `dest/{pagePath}/client.js`
- Per-page `style.css` → `dest/{pagePath}/style.css`
- Per-layout `{name}.layout.client.js` → `dest/{name}.layout.client.js`
- Per-layout `{name}.layout.css` → `dest/{name}.layout.css`

Output filenames can be content-hashed. The `scripts` and `styles` arrays passed to page/layout functions contain the URL paths to these built assets (same as domstack today).

Static non-JS/CSS assets (images, fonts, etc.) are copied to `dest/` as-is.

`dest/` is served via `@fastify/static`.

---

## Implementation Phases

### Phase 1 — Core wiring (MVP)

Goal: A page.js can render server-side with request context.

- Copy `identifyPages()` from domstack (or depend on domstack internals)
- Copy `resolve-vars.js`, `page-data.js`, `page-builders/` from domstack
- Extend `PageData.renderInnerPage()` to accept and pass `{ request, reply }` to the page function
- Implement `identifyPages` → Fastify route registration loop
- Run esbuild for client bundles on plugin startup
- Register `@fastify/static` for `dest/`
- Wire up `global.vars.js`, `page.vars.js`, `global.data.js`

No watch mode yet. Rebuild requires server restart.

### Phase 2 — Watch mode

- Chokidar watcher
- Smart rebuild: which files affect which pages/layouts/templates
- esbuild watch context for client bundles
- Module cache invalidation for re-imported page/layout/vars files (ESM cache busting via query param trick or by restarting the require cache)

### Phase 3 — Static page optimization

- `export const dynamic = false` hint on page.js
- Pre-render on startup, serve from in-memory cache or disk
- Cache invalidation in watch mode

### Phase 4 — Templates

- Port `*.template.js` support for RSS feeds, sitemaps, etc.
- Templates run at startup and write to `dest/` (not served as routes)

---

## Key Files to Copy from domstack

- `lib/identify-pages.js` — page/layout/template/global file discovery
- `lib/build-pages/resolve-vars.js` — var resolution (function or object)
- `lib/build-pages/page-data.js` — PageData class (needs extension for request/reply)
- `lib/build-pages/page-builders/` — js/md/html builders
- `lib/build-esbuild/` — esbuild pipeline
- `lib/build-static/` — static asset copy
- `lib/helpers/` — utilities

---

## Open Questions

1. **ESM cache invalidation in watch mode** — Node ESM module cache can't be cleared without restarting the process. Options:
   - Restart fastify on page/vars/layout file changes (simplest, acceptable in dev)
   - Use a cache-busting import URL trick (`import(path + '?t=' + Date.now())`)
   - Use a worker thread for rendering (like domstack does) and kill/restart it on change

2. **`fastify-plugin` wrapping** — Should the plugin use `fp()` to break encapsulation? Probably yes for the static decorator, but the routes themselves should be encapsulated so users can add auth hooks etc. Needs thought.

3. **Route prefix** — Should all domstack routes be registered under a configurable prefix? Probably `prefix: '/'` by default, configurable.

4. **Markdown and HTML pages** — These are inherently static (no `request`/`reply`). They still work fine — `request`/`reply` are just `undefined` when called from the md/html builders. Or we skip passing them for those types.

5. **Autoload-style hooks** — Should we support `.autohooks.js` files in the page directory tree for scoping Fastify hooks (auth, etc.) to subtrees? This would let you protect `/admin/**` with an auth hook collocated in `src/admin/.autohooks.js`. Probably Phase 2+.
