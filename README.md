# @domstack/fastify
[![latest version](https://img.shields.io/npm/v/@domstack/fastify.svg)](https://www.npmjs.com/package/@domstack/fastify)
[![Actions Status](https://github.com/bcomnes/domstack-fastify/workflows/tests/badge.svg)](https://github.com/bcomnes/domstack-fastify/actions)
[![downloads](https://img.shields.io/npm/dm/@domstack/fastify.svg)](https://npmtrends.com/@domstack/fastify)
![Types in JS](https://img.shields.io/badge/types_in_js-yes-brightgreen)
[![neostandard javascript style](https://img.shields.io/badge/code_style-neostandard-7fffff?style=flat&labelColor=ff80ff)](https://github.com/neostandard/neostandard)
[![Socket Badge](https://socket.dev/api/badge/npm/package/@domstack/fastify)](https://socket.dev/npm/package/@domstack/fastify)

A [Fastify](https://fastify.dev) plugin that brings the [domstack](https://domstack.net) page/layout/variable-cascade system into a Fastify server. Pages have access to the full `request` context alongside the domstack variable cascade — enabling dynamic, server-rendered hypermedia apps using the same `src` directory structure you already know.

```
npm install @domstack/fastify
```

## Usage

```js
import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import domstackFastify from '@domstack/fastify'

const fastify = Fastify()

// Register @fastify/static first, pointing at your dest directory.
// @domstack/fastify does not register it for you.
await fastify.register(fastifyStatic, {
  root: new URL('public', import.meta.url).pathname,
  prefix: '/',
  index: false,
  decorateReply: false,
})

await fastify.register(domstackFastify, {
  src: 'src',    // domstack source directory
  dest: 'public' // output directory for client bundles and static assets
})

await fastify.listen({ port: 3000 })
```

On startup the plugin:

1. Discovers pages, layouts, and global files in `src`
2. Runs esbuild to bundle client JS/CSS into `dest`
3. Copies static assets from `src` to `dest`
4. Pre-renders `page.js`, `page.md`, and `page.html` files into `dest/` as static files
5. Initializes domstack page data in the Fastify process
6. Registers `GET` page routes and colocated method routes such as `post.route.js`

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `src` | `string` | — | Path to the domstack source directory (**required**) |
| `dest` | `string` | — | Output directory for client bundles and static assets (**required**) |
| `watch` | `boolean` | `false` | Enable asset/static rebuild watching. Route module changes require Fastify process restart. |
| `build` | `boolean \| 'if-missing'` | `true` | Build outputs at startup, skip startup builds, or build only when `dest` is empty/missing |
| `prefix` | `string` | `''` | URL prefix for all page routes (e.g. `'/app'`). Static assets always serve from `/`. |
| `ignore` | `string[]` | `[]` | Glob patterns to exclude during page discovery |
| `buildDrafts` | `boolean` | `false` | Include draft pages (`.draft.{js,ts,md,html}`) |
| `target` | `string[]` | esbuild default | esbuild target environments (e.g. `['es2020']`) |
| `routeParams` | `boolean` | `true` | Map `_id` to `:id` and `__country-__language` to `:country-:language` |
| `dirNameRoutePrefix` | `boolean \| function` | `true` | Autoload-compatible directory route prefix handling |
| `autoHooks` | `boolean` | `false` | Enable scoped `autohooks.js` files for domstack routes |
| `cascadeHooks` | `boolean` | `false` | Cascade parent autohooks into child route paths |
| `overwriteHooks` | `boolean` | `false` | Reset cascaded hooks when a nested autohook is found |
| `autoHooksPattern` | `RegExp` | autoload default | Customize which files count as autohooks |

## Pages

`@domstack/fastify` uses two distinct page filename conventions to separate static pre-rendering from dynamic server-rendered routes:

| Filename | Behavior |
|---|---|
| `page.js` / `page.ts` | **Static** — pre-rendered at startup, written to `dest/`, served as a static file |
| `page.route.js` / `get.route.js` | **Dynamic** — registered as a Fastify `GET` route, rendered per-request with `request`/`reply` context |
| `post.route.js`, `put.route.js`, `patch.route.js`, `delete.route.js`, `head.route.js`, `options.route.js` | **Method route** — registered as a colocated Fastify action route |
| `page.md`, `page.html`, `README.md` | **Static** — always pre-rendered as static files |

### Dynamic pages (`page.route.js`)

`page.route.js` files become Fastify `GET` routes. The default export receives the standard domstack params **plus** `request` and `reply`:

```js
// src/bookmarks/page.route.js
export const vars = { title: 'Bookmarks', layout: 'root' }

export default async function ({ vars, request }) {
  const user = request.user  // set by a Fastify hook
  const bookmarks = await fetchBookmarks(user.id)
  return `<ul>${bookmarks.map(b => `<li><a href="${b.url}">${b.title}</a></li>`).join('')}</ul>`
}
```

Pages can also export an optional `load(ctx)` function. It runs before the default page function for `GET` requests and before action render helpers such as `ctx.renderPage()`.

```js
export async function load ({ request }) {
  return {
    bookmarks: await request.server.bookmarks.list()
  }
}

export default function ({ data, state }) {
  return `<h1>Bookmarks</h1><p>${state.message ?? ''}</p><p>${data.bookmarks.length}</p>`
}
```

The `request` object contains:

| Property | Type | Description |
|---|---|---|
| `method` | `string` | HTTP method (`GET`, `POST`, …) |
| `url` | `string` | Full request URL |
| `params` | `Record<string, string>` | Route params (e.g. `{ id: '123' }`) |
| `query` | `Record<string, string>` | Parsed query string |
| `headers` | `Record<string, string \| string[]>` | Request headers |

### Static pages (`page.js`)

`page.js` files are always pre-rendered at startup and written to `dest/`. No Fastify route is registered for them — `@fastify/static` serves them directly.

```js
// src/about/page.js
export const vars = { title: 'About' }

export default async function ({ vars }) {
  return `<h1>${vars.siteName}</h1><p>This is rendered once at startup.</p>`
}
```

In watch mode, static pages are re-rendered whenever a page or global file changes.

### MD and HTML pages

Markdown and HTML pages work the same as in `@domstack/static` — variables are available via [Handlebars](https://handlebarsjs.com) template blocks. Directory-index `page.md` and `page.html` files are always pre-rendered as static files. The request context is not available in markdown or HTML pages.

### Loose markdown pages

Any `.md` file that isn't named `page.md` or `README.md` is a loose markdown page. It gets a Fastify route at its filename stem (without the `.html` extension):

```
src/notes.md          → GET /notes
src/blog/intro.md     → GET /blog/intro
```

### Route mapping

| Page file | Behavior |
|---|---|
| `page.route.js` (root) | `GET /` |
| `get.route.js` (root) | `GET /` |
| `bookmarks/page.route.js` | `GET /bookmarks` |
| `bookmarks/post.route.js` | `POST /bookmarks` |
| `bookmarks/_id/patch.route.js` | `PATCH /bookmarks/:id` |
| `blog/_id/page.route.js` | `GET /blog/:id` |
| `geo/__country-__language/page.route.js` | `GET /geo/:country-:language` |
| `about/page.js` | Static file: `dest/about/index.html` |
| `notes.md` (loose) | `GET /notes` |
| `blog/intro.md` (loose) | `GET /blog/intro` |

Segments starting with `_` become Fastify route params (`:paramName`). Mixed params use autoload's double-underscore convention. The resulting `params` are available on `request.params` in page functions and `ctx.params` in method routes.

If both `page.route.js` and `get.route.js` exist in the same directory, startup fails with a duplicate page-route error.

## Method Routes

Method route files colocate form actions and mutations with the page they support. The default export receives a route context with live Fastify objects, aliases for `params`, `query`, and `body`, page metadata, render helpers, and response helpers.

```js
// src/bookmarks/post.route.js
export const schema = {
  body: {
    type: 'object',
    required: ['title'],
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1 },
    },
  },
}

export default async function createBookmark (ctx) {
  const result = await ctx.request.server.bookmarks.create(ctx.body)

  if (!result.ok) {
    return ctx.renderPage({
      page: './page.route.js',
      statusCode: 400,
      state: { errors: result.errors, values: ctx.body },
    })
  }

  return ctx.seeOther('/bookmarks')
}
```

Response helpers include `ctx.redirect()`, `ctx.seeOther()`, `ctx.noContent()`, `ctx.html()`, and `ctx.json()`. Returning a string or `fragtml` result sends HTML. Returning a plain object sends JSON through Fastify.

### JSDoc Types

Route modules can use the exported JSDoc-friendly types. Schema-aware helpers infer `ctx.body`, `ctx.params`, `ctx.query`, and `ctx.headers` from standard Fastify JSON Schema when the schema is typed as a const value.

```js
/**
 * @import { MethodRouteFunctionForSchema } from '@domstack/fastify'
 */

export const schema = {
  body: /** @type {const} */ ({
    type: 'object',
    required: ['title'],
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1 },
    },
  }),
}

/** @type {MethodRouteFunctionForSchema<typeof schema>} */
export default async function createBookmark (ctx) {
  const title = ctx.body.title
  return ctx.json({ title })
}
```

This uses `json-schema-to-ts` type inference and expects normal strict TypeScript/JSDoc checking.

### Forms and Validation

Body parsing is caller-owned. Register the parser you need before registering domstack routes:

```js
import fastifyFormbody from '@fastify/formbody'

await fastify.register(fastifyFormbody)
await fastify.register(domstackFastify, { src: 'src', dest: 'public' })
```

Fastify schema validation remains standard. To render HTML for validation failures, export `validationError(ctx, error)` from the route module:

```js
export function validationError (ctx, error) {
  return ctx.renderPage({
    page: './page.route.js',
    statusCode: 400,
    state: {
      errors: ctx.formErrors(error),
      values: ctx.body,
    },
  })
}
```

Form helpers are available on the route context and as named exports: `formErrors`, `fieldError`, `stringField`, `booleanField`, and `arrayField`.

### App-Owned Flash With Cookies

Domstack does not own flash-message storage, but it supports the normal flow through live Fastify `request`/`reply`, redirects, and page loaders. One app-owned option is a signed cookie using `@fastify/cookie`:

```js
import cookie from '@fastify/cookie'
import domstackFastify from '@domstack/fastify'

const flashCookieName = 'domstack_flash'
const flashCookieOptions = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  signed: true,
}

await fastify.register(cookie, {
  secret: process.env.COOKIE_SECRET,
})

fastify.decorate('flash', {
  set (reply, message) {
    reply.setCookie(flashCookieName, JSON.stringify([message]), flashCookieOptions)
  },

  consume (request, reply) {
    const signedValue = request.cookies?.[flashCookieName]
    if (!signedValue) return []

    reply.clearCookie(flashCookieName, { path: '/' })
    const unsigned = request.unsignCookie(signedValue)
    if (!unsigned.valid || !unsigned.value) return []

    try {
      const messages = JSON.parse(unsigned.value)
      return Array.isArray(messages) ? messages.map(String) : []
    } catch {
      return []
    }
  },
})

await fastify.register(domstackFastify, {
  src: 'src',
  dest: 'public',
})
```

A POST route can set the flash and redirect:

```js
// src/bookmarks/post.route.js
export default async function createBookmark (ctx) {
  await ctx.request.server.bookmarks.create(ctx.body)
  ctx.request.server.flash.set(ctx.reply, 'Bookmark saved.')
  return ctx.seeOther('/bookmarks')
}
```

The next GET consumes and clears it from a loader:

```js
// src/bookmarks/page.route.js
export async function load ({ request, reply }) {
  return {
    flash: request.server.flash.consume(request, reply),
  }
}

export default function ({ data }) {
  return `<p>${data.flash.join(' ')}</p>`
}
```

### Partials

Pages can export named partial functions. Method routes can render them without any client-framework-specific API:

```js
// src/bookmarks/page.route.js
export const partials = {
  form: ({ state }) => `<form><p>${state.errors?.title ?? ''}</p></form>`,
}

// src/bookmarks/post.route.js
export default async function postBookmark (ctx) {
  return ctx.renderPartial('form', {
    page: './page.route.js',
    statusCode: 422,
    state: { errors: { title: 'Required' }, values: ctx.body },
  })
}
```

## Variable cascade

Variables cascade from global to page level, just like in `@domstack/static`:

```
global.vars.js → page.vars.js → page frontmatter / page.vars export
```

```js
// src/global.vars.js
export default {
  siteName: 'My Site',
  lang: 'en',
}
```

```js
// src/blog/page.route.js
export const vars = {
  title: 'Blog',       // overrides nothing; adds `title`
  layout: 'blog',      // selects the "blog" layout
}

export default async function ({ vars, request }) {
  return `<h1>${vars.siteName}</h1>` // siteName comes from global.vars.js
}
```

## Per-page route options

`page.route.js` files can export a `routeOptions` function to customize the Fastify route options object for that specific page. This lets you attach hooks, add `config` values, apply `constraints`, or do anything else Fastify's [`RouteShorthandOptions`](https://fastify.dev/docs/latest/Reference/Routes/#routes-options) supports — scoped to one page.

```js
// src/admin/page.route.js

/**
 * @import { RouteOptionsHook } from '@domstack/fastify'
 */

/** @param {RouteOptionsHook} options */
export function routeOptions (options) {
  return {
    ...options,
    config: { auth: true, role: 'admin' },
    constraints: { host: 'admin.example.com' },
  }
}

export default function ({ vars }) {
  return `<h1>Admin</h1>`
}
```

The function receives the base options object (which already contains `schema` if you exported one) and must return the final options. It can be async.

```js
// src/hooks/page.route.js — add a response hook to one page

export function routeOptions (options) {
  return {
    ...options,
    onSend (req, reply, payload, done) {
      reply.header('cache-control', 'no-store')
      done(null, payload)
    },
  }
}
```

The following fields are managed by `@domstack/fastify` and should not be overridden in `routeOptions`:

| Field | Reason |
|---|---|
| `url` | Set from the directory structure |
| `method` | Always `GET` — pages are read-only |
| `handler` | Always the domstack render handler |

Everything else in `RouteShorthandOptions` is available: `schema`, `config`, `constraints`, `onRequest`, `preHandler`, `onSend`, `preSerialization`, `logLevel`, `exposeHeadRoute`, `errorHandler`, etc.

> **Note:** `routeOptions` is read at startup during route registration. Changes to it require a server restart (same as `schema`).

## Scoped Autohooks

Domstack routes can use autoload-compatible scoped hook files when `autoHooks: true` is set:

```text
src/
  autohooks.js
  bookmarks/
    autohooks.js
    page.route.js
    post.route.js
```

Each autohook module default-exports a Fastify plugin function. With `cascadeHooks: true`, parent hooks apply to child route paths. With `overwriteHooks: true`, a nested hook file replaces the inherited cascade from that point down.

Ignored subtrees are not scanned for pages, method routes, assets, templates, or hook files, so `ignore` can be used as the boundary between domstack-owned route trees and `@fastify/autoload`-owned route trees.

## Rendering Defaults

The bundled default root layout uses [`fragtml`](https://www.npmjs.com/package/fragtml) for server-side HTML rendering. String-returning pages are inserted as trusted page HTML by the layout, so existing pages that return HTML strings still render as markup.

The package no longer configures Preact as the default JSX runtime for esbuild. Client `.jsx` and `.tsx` bundles still work, but apps that use React, Preact, or another JSX runtime should configure that runtime in `esbuild.settings.js`:

```js
export default function esbuildSettings (options) {
  return {
    ...options,
    jsx: 'automatic',
    jsxImportSource: 'preact',
  }
}
```

## Layouts

Layouts work the same as in `@domstack/static`. The default layout is the built-in `root` layout. Custom layouts live anywhere in `src` and are named `*.layout.{js,ts}`.

```js
// src/layouts/blog.layout.js
export default function ({ vars, scripts, styles, children }) {
  return `<!DOCTYPE html>
<html lang="${vars.lang}">
<head>
  <title>${vars.title}</title>
  ${styles}
</head>
<body>
  <nav>...</nav>
  ${children}
  ${scripts}
</body>
</html>`
}
```

## Templates

Files named `*.template.js` (or `.ts`) generate arbitrary output files at startup. They're ideal for RSS feeds, sitemaps, `robots.txt`, or any file that needs access to the full page list.

```js
// src/sitemap.template.js
export default async function ({ vars, pages, template }) {
  const urls = pages.map(p => `  <url><loc>/${p.pageInfo.path}</loc></url>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`
}
```

The template function receives `{ vars, pages, template }` and can return:

| Return type | Description |
|---|---|
| `string` | Written to `dest/` using the template's filename stem (e.g. `sitemap.template.js` → `dest/sitemap`) |
| `{ outputName, content }` | Written to `dest/` with a custom filename |
| `[{ outputName, content }, …]` | Multiple output files |
| `AsyncIterable<{ outputName, content }>` | Streamed output files (for large sets) |

Template output is written to `dest/` at startup, then served as static files by `@fastify/static`. In watch mode, templates are re-run whenever the template file or any page/global data file changes.

## Build API

For production builds that should not run during server startup, use the build subpath:

```js
import { buildDomstackFastify } from '@domstack/fastify/build.js'

await buildDomstackFastify({
  src: 'src',
  dest: 'public',
})
```

Then start the server with startup builds disabled:

```js
await fastify.register(domstackFastify, {
  src: 'src',
  dest: 'public',
  build: false,
})
```

## Global files

| File | Description |
|---|---|
| `global.vars.js` | Site-wide variables available to all pages and layouts |
| `global.data.js` | Derive and aggregate data from all pages before rendering |
| `global.css` | Global stylesheet loaded on every page |
| `global.client.js` | Global client script loaded on every page |
| `esbuild.settings.js` | Customize esbuild bundler settings |
| `markdown-it.settings.js` | Customize the markdown-it renderer |

## Watch mode

In development, enable watch mode to rebuild on file changes:

```js
await fastify.register(domstackFastify, {
  src: 'src',
  dest: 'public',
  watch: true,
})
```

Watch mode uses [chokidar](https://github.com/paulmillr/chokidar) to detect changes and applies the minimal rebuild needed:

| Change | Action |
|---|---|
| `global.vars.*`, `esbuild.settings.*` | Full asset/static rebuild |
| `global.data.*`, page files, layout files | Page/static rebuild |
| `*.template.*` files | Template/static rebuild |
| Client bundles, stylesheets | esbuild handles rebundling automatically |

Dynamic page modules, method route modules, schemas, loaders, route options, and autohooks are loaded in the Fastify process. Use Fastify's normal restart workflow, such as `fastify start -w`, as the ESM cache boundary during development.

## License

MIT
