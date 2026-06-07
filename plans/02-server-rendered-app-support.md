# @domstack/fastify — Server-Rendered App Support Plan

## Goal

Add generic server-rendered application primitives to `@domstack/fastify` so it can host form-driven, progressively enhanced web apps without requiring client-side API fetches.

This is intentionally **not** an htmx integration. The plugin should not know about `HX-*` headers, swap semantics, or any client framework. The goal is to provide normal HTTP route methods, form handling, redirects, partial rendering, route-local hooks, and shared loader/action conventions that work for plain HTML forms, htmx, Turbo, fetch, or any other hypermedia client.

## Non-Goals

- Do not depend on `htmx.org`.
- Do not emit or interpret `HX-*` headers.
- Do not prescribe client-side navigation behavior.
- Do not reintroduce a client-framework requirement.
- Do not integrate with or require `fastify-fragtml`. Apps can register it independently for non-domstack routes, but domstack routes should use the domstack rendering pipeline directly.
- Do not make every domstack page dynamic. `page.js`, `page.md`, and `page.html` should remain static by default.
- Do not implement in-process route/page hot reloading. In development, use Fastify's process restart workflow, such as `fastify start -w`, as the cache boundary.

## Current State

Implemented before this plan:
- `page.route.js` becomes a Fastify `GET` route.
- `page.js`, directory-index markdown, and directory-index HTML are pre-rendered static pages.
- Loose markdown pages get clean GET routes.
- `schema` and `routeOptions(options)` exports are read from `page.route.js`.
- Dynamic GET rendering used a worker thread for ESM cache isolation.

The gap:
- Only `GET` page routes are discovered.
- There is no colocated convention for `POST`, `PUT`, `PATCH`, or `DELETE`.
- Server-side form actions still need to live in manually registered Fastify routes.
- There is no generic helper for "render the same page again with errors" after a failed mutation.
- There is no generic partial/inner rendering API exposed to route handlers.
- Dynamic rendering needed to move into the Fastify process so pages, loaders, and actions could all use live Fastify request/reply/decorators under normal Fastify restart-on-change development.

## Core Design Principle

Keep **route handlers** and **page rendering** in the Fastify process:

- Route handlers, page functions, loaders, and render helpers run in the Fastify process.
- They can access live `request`, `reply`, decorators, parsers, auth state, DB plugins, and hooks.
- Fastify CLI/watch restarts the process during development, so ESM cache isolation comes from process restart instead of an internal render worker.
- Route handlers that need HTML call render helpers that use the initialized domstack page data in-process.

This makes the Fastify package simpler than the static/watch pipeline: there is no in-process render-worker reload loop to maintain.

## File Conventions

Keep `page.route.js` as the existing GET-page convention.

Add method route files for same-path non-GET handlers:

```text
src/
  bookmarks/
    page.route.js       -> GET /bookmarks
    post.route.js       -> POST /bookmarks
    _id/
      page.route.js     -> GET /bookmarks/:id
      patch.route.js    -> PATCH /bookmarks/:id
      delete.route.js   -> DELETE /bookmarks/:id
```

For named actions, use normal directory structure:

```text
src/
  bookmarks/
    _id/
      delete/
        post.route.js   -> POST /bookmarks/:id/delete
      toggle-star/
        post.route.js   -> POST /bookmarks/:id/toggle-star
```

Supported method filenames:

```text
get.route.js
post.route.js
put.route.js
patch.route.js
delete.route.js
head.route.js
options.route.js
```

Compatibility rules:
- `page.route.js` is an alias for `get.route.js`.
- If both `page.route.js` and `get.route.js` exist in the same directory, treat it as a duplicate-route error.
- `get.route.js` is supported immediately for route parity with the other method route files.
- Existing `page.route.js` behavior remains unchanged.

## Route Mapping and URLs

Route path generation should follow Fastify autoload-style filesystem conventions by default.

Defaults:
- Directory segments become URL path segments.
- A directory segment starting with `_` becomes a route param when route params are enabled.
- `routes/blog/_year/page.route.js` maps to `GET /blog/:year/`.
- Mixed parameter segments using autoload's `__` convention should work when route params are enabled, such as `routes/__country-__language/page.route.js` mapping to `GET /:country-:language/`.
- `routes/bookmarks/post.route.js` maps to `POST /bookmarks/`.
- `routes/bookmarks/delete/post.route.js` maps to `POST /bookmarks/delete/`.
- `page.route.js` and `get.route.js` map to the directory index route.
- Loose markdown files keep their static-style filename route behavior unless explicitly changed later.

The route path mapper should match `@fastify/autoload` conventions by default until a concrete domstack-specific need says otherwise.

Initial options:

```js
await fastify.register(domstackFastify, {
  src: 'routes',
  dest: 'public',
  routeParams: true,
  dirNameRoutePrefix: true,
})
```

Compatibility scope:
- With `routeParams: true`, `_id` maps to `:id` and mixed `__country-__language` style segments map to `:country-:language`.
- If `routeParams` is false, `_id` and `__country-__language` remain literal path segments.
- Support autoload-compatible `dirNameRoutePrefix`, including `true`, `false`, and a synchronous rewrite function that can return a string or `false`.
- Domstack route files remain domstack route files: `page.route.js`, `get.route.js`, `post.route.js`, and the other method route names. Do not treat arbitrary autoload plugin files such as `index.js` or `users.js` as domstack page/action routes.
- `page.route.js` and `get.route.js` are domstack's directory-index route files. If a future need appears for autoload's `indexPattern`, add it as an explicit compatibility option rather than changing method route discovery implicitly.

Keep route registration paths and public page metadata related but distinct:
- `route.url` is the Fastify route pattern used for registration, including params such as `/blog/:year/`.
- `page.url` is the public URL metadata for linkable page routes. For static directory-style pages, use the canonical trailing-slash URL.
- Dynamic param pages may expose a pattern URL such as `/blog/:year/` or a `null` concrete URL if no complete URL can be known. Do not invent concrete param values.
- The plugin `prefix` should be reflected in public URL metadata because layouts, navs, templates, and redirects need deploy-correct links.
- Method/action routes have `route.url`; they are not necessarily linkable pages and should not be forced into `page.url`.

## Route Discovery Data Model

Keep page discovery and method route discovery conceptually separate.

`SiteData.pages` should remain page-only and preserve the `@domstack/static` meaning: pages have layouts, page vars, styles, client bundles, workers, output names, and page/template introspection metadata.

Method route files are Fastify handlers colocated with pages. They should not be forced into `SiteData.pages`.

Add a separate route discovery structure:

```js
{
  routes: [
    {
      method: 'POST',
      url: '/bookmarks/',
      filepath: '/abs/routes/bookmarks/post.route.js',
      relname: 'bookmarks/post.route.js',
      path: 'bookmarks',
      outputRelname: null,
      page: matchingPageInfoOrNull,
    },
  ],
  routeHooks: [
    {
      filepath: '/abs/routes/bookmarks/autohooks.js',
      relname: 'bookmarks/autohooks.js',
      path: 'bookmarks',
    },
  ],
}
```

Implementation can share the same directory walk for performance, but the data model should keep pages and method routes distinct. This keeps templates, global data, and page introspection from seeing action endpoints as pages.

## Route Module Shape

Method route files should use the same named exports as `page.route.js` where possible:

```js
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

export function routeOptions (options) {
  return {
    ...options,
    config: { auth: true },
  }
}

export default async function postBookmark (ctx) {
  const result = await ctx.request.server.bookmarks.create(ctx.body)

  if (!result.ok) {
    return ctx.renderPage({
      page: './page.route.js',
      statusCode: 400,
      state: { errors: result.errors },
    })
  }

  return ctx.redirect('/bookmarks/', { statusCode: 303 })
}
```

The default export remains the route handler.

Method route modules should support schema-derived typing using `@fastify/type-provider-json-schema-to-ts` or an equivalent `json-schema-to-ts` based helper. Because `@domstack/fastify` registers discovered routes internally, route modules need their own typed function helpers instead of relying only on user-written `fastify.withTypeProvider()` calls:

```js
/**
 * @import { MethodRouteFunctionForSchema } from '@domstack/fastify'
 */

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

/** @type {MethodRouteFunctionForSchema<typeof schema>} */
export default async function postBookmark (ctx) {
  // ctx.body.title is typed as string
  const title = ctx.body.title
  return ctx.json({ title })
}
```

Applications that use TypeScript can also use `@fastify/type-provider-json-schema-to-ts` with their normal Fastify plugins. Domstack route module types should be compatible with that ecosystem and should not introduce a competing schema language.

## Route Context

Action handlers should receive a main-thread context:

```js
{
  request,
  reply,
  params,
  query,
  body,
  vars,
  page,
  pages,
  route,
  renderPage,
  renderInner,
  renderPartial,
  redirect,
  seeOther,
  noContent,
  html,
  json,
}
```

Definitions:
- `request` and `reply` are the live Fastify objects.
- `params`, `query`, and `body` are convenience aliases for `request.params`, `request.query`, and `request.body`.
- `vars` is the route file's static domstack vars resolved through the cascade where applicable.
- `page` is the current route/page metadata.
- `pages` is the initialized page list.
- `route` contains the resolved method, URL, source filepath, and output path metadata.
- `renderPage()` renders a full page response in the Fastify process.
- `renderInner()` renders the inner page body without the root layout.
- `renderPartial()` renders an explicit named partial exported by a page module.
- Response helpers are generic HTTP helpers, not client-framework helpers.

## Live Request Context

Dynamic Fastify pages should receive the same live Fastify request/reply objects as method route handlers:

```js
export default async function ({ request }) {
  const user = request.user
  return user ? `Hello ${user.username}` : 'Hello'
}
```

Applications remain responsible for registering the Fastify plugins, hooks, and decorators that make request state available. For example, auth plugins, cookie/session plugins, DB clients, and flags should be registered before `@domstack/fastify` or in the same Fastify encapsulation scope.

If an application wants a shared view-context helper, it can define one in normal application code and call it from page `load()` functions or method routes. `@domstack/fastify` should not prescribe a context shape or serialize app state by default.

## Generic Partial Rendering

Add rendering helpers that expose domstack's existing rendering layers:

```js
await ctx.renderPage({ page: './page.route.js', state })
await ctx.renderInner({ page: './page.route.js', state })
```

Initial scope:
- `renderPage()` returns the full layout.
- `renderInner()` returns the page body without the root layout.
- `renderInner()` is public from the first server-rendered app release.
- `renderPartial(name)` renders an explicit named partial exported by the current or target page module.
- Render helpers accept `statusCode`, `headers`, and additional `state`.
- Apps own representation selection. For example, an app can inspect request headers or query params and choose `renderPage()`, `renderInner()`, `renderPartial()`, or `ctx.html()`.
- Do not add a framework-level layout-fragment API that inspects target names such as `main`, parses layout output, or knows about client-side swap targets.
- `renderInner()` must be reliable enough for app-owned fragment rendering. If the app's layout treats page children as its main content region, `renderInner()` is the generic way to return that region.

Named partials are explicit page exports rather than parsed HTML or layout fragments.

Example:

```js
export const partials = {
  form: ({ vars, state }) => html`
    <form method="post">
      ${state.errors?.title ? html`<p>${state.errors.title}</p>` : null}
      <input name="title" value="${state.values?.title ?? ''}">
      <button>Save</button>
    </form>
  `,
}
```

Then:

```js
return ctx.renderPartial('form', { state: { errors, values } })
```

Named partials are generic and app-owned. htmx can consume them, but so can tests, fetch clients, or any progressively enhanced form flow.

## Response Helpers

Provide small helpers that normalize common HTTP responses:

```js
return ctx.redirect('/login/')
return ctx.seeOther('/bookmarks/')
return ctx.noContent()
return ctx.html('<p>Saved</p>', { statusCode: 200 })
return ctx.json({ ok: true })
```

Rules:
- If the handler returns `undefined` and `reply.sent` is true, do nothing.
- If the handler returns a response helper result, apply it.
- If the handler returns a string or domstack renderable, send `text/html`.
- If a method route handler returns a plain object, send it as JSON, matching Fastify's default response behavior.
- `ctx.json()` remains available for explicit JSON responses, but it is not required for plain object returns.
- This plain-object JSON rule applies to method route handlers, not `page.js` or `page.route.js` page render functions. Page render function return values continue through domstack rendering/layout behavior.

## Loader + Action Pattern

Allow pages to colocate data loading with rendering:

```js
export async function load (ctx) {
  return {
    bookmarks: await ctx.request.server.bookmarks.list(ctx.request.context.user.id),
  }
}

export default function view ({ data, state }) {
  return html`
    <h1>Bookmarks</h1>
    ${state.message ? html`<p>${state.message}</p>` : null}
    <ul>
      ${data.bookmarks.map(bookmark => html`<li>${bookmark.title}</li>`)}
    </ul>
  `
}
```

For `GET`, the plugin runs `load()` before `default`.

For actions, route handlers can reuse the same loader on validation failure:

```js
export default async function post (ctx) {
  const result = await save(ctx.body)
  if (!result.ok) {
    return ctx.renderPage({
      page: './page.route.js',
      state: { errors: result.errors, values: ctx.body },
    })
  }

  return ctx.seeOther('/bookmarks/')
}
```

This is the main ergonomics win for server-rendered apps: success can redirect, while failure re-renders the same page with errors and submitted values.

## Form Body Support

Do not require a parser by default. Fastify body parsing remains caller-owned.

Add documentation and tests for:
- `@fastify/formbody`
- `multipart` left to caller plugins
- JSON bodies through normal Fastify parsing

`@domstack/fastify` should not install or detect body parser plugins. Apps must register the parser they need at the correct Fastify encapsulation scope before domstack routes are registered:

```js
import fastifyFormbody from '@fastify/formbody'

await fastify.register(fastifyFormbody)

await fastify.register(domstackFastify, {
  src: 'routes',
  dest: 'public',
})
```

Or, if the app wants form parsing only for a page route subtree, register the parser in the same Fastify encapsulation scope that registers that domstack subtree.

Documentation must include both patterns:
- Global parser registration before `@domstack/fastify`.
- Encapsulated parser registration for a specific domstack route subtree.

If no matching parser is registered, `ctx.body` follows Fastify behavior for that content type.

## Validation Errors

Fastify schema validation already works, but its default response is machine-oriented. Server-rendered apps need a way to render validation errors.

Add route-level exports:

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

Default behavior should remain Fastify's standard validation response unless the route exports `validationError`.

Implementation rules:
- Fastify schema validation happens before the route handler runs, so `validationError()` must be wired through route error handling, not through the normal handler body.
- Only call `validationError(ctx, error)` for Fastify validation errors, such as errors with `error.validation`.
- Build the same `RouteContext` shape for `validationError()` that method route handlers receive, including live `request`, `reply`, `body`, and render/form helpers.
- If both `validationError` and a user-provided `routeOptions().errorHandler` exist, `validationError` wins only for validation errors.
- Non-validation errors should delegate to the user-provided `errorHandler` when present; otherwise, preserve Fastify's default error behavior.
- If `validationError()` throws or returns `undefined` without sending a response, let Fastify's normal error behavior handle the failure.

Provide generic helpers:
- `formErrors(error)`
- `fieldError(errors, fieldName)`
- `stringField(body, name)`
- `booleanField(body, name)`
- `arrayField(body, name)`

These helpers are useful for plain forms and not tied to htmx.

## Route-Local Hooks

Keep `routeOptions(options)` as the extension point for all methods.

For method files, `routeOptions()` receives the same base options:

```js
{
  method: 'POST',
  url: '/bookmarks',
  schema,
}
```

Managed fields:
- `method`
- `url`
- `handler`

Everything else can be customized:
- `schema`
- `preHandler`
- `onRequest`
- `onSend`
- `errorHandler`
- `config`
- `constraints`
- `logLevel`

As with normal Fastify routes, `schema`, `routeOptions`, hook, loader, page, and method handler changes are picked up by restarting the Fastify process. In development, use Fastify CLI watch/restart rather than in-process module reloading.

## Scoped Route Tree Hooks

`@domstack/fastify` should coexist with `@fastify/autoload`; it should not replace it.

The intended application split is:

- `@fastify/autoload` owns application/plugin composition and pure route subtrees such as `routes/api/**`.
- `@domstack/fastify` owns page-oriented route subtrees such as `routes/bookmarks/page.route.js`, `routes/bookmarks/post.route.js`, and colocated layouts/assets/templates.

An app should be able to point domstack at the route root and ignore subtrees owned by autoload:

```js
await fastify.register(AutoLoad, {
  dir: join(import.meta.dirname, 'routes/api'),
  routeParams: true,
  autoHooks: true,
})

await fastify.register(domstackFastify, {
  src: join(import.meta.dirname, 'routes'),
  dest: join(import.meta.dirname, 'public'),
  autoHooks: true,
  cascadeHooks: true,
  ignore: [
    'api/**',
    '**/*.test.js',
    '**/*.schema.js',
  ],
})
```

For domstack-owned routes, add scoped hook files with an autoload-like convention:

```text
routes/
  autohooks.js          -> applies to all domstack routes under routes/
  api/                  -> ignored; owned by @fastify/autoload
    routes.js
  bookmarks/
    autohooks.js        -> applies to bookmarks domstack routes
    page.route.js
    post.route.js
    _id/
      page.route.js
```

Autohook behavior should intentionally mirror `@fastify/autoload`:
- Default option values should mirror autoload where applicable: `autoHooks`, `cascadeHooks`, and `overwriteHooks` are off unless explicitly enabled.
- `autoHooks: true` enables scoped hook files. If false, hook files are ignored by route registration.
- `cascadeHooks: true` makes parent hook files continue into child directories. With `autoHooks: true` and `cascadeHooks: false`, a hook file applies only to domstack routes loaded from that directory level.
- `overwriteHooks: true` only matters when `cascadeHooks` is true. When a nested hook file is found, it restarts the hook cascade from that directory instead of accumulating parent hooks.
- Default hook discovery should use autoload's default `autoHooksPattern`: `/^[_.]?auto_?hooks(?:\.ts|\.js|\.cjs|\.mjs|\.cts|\.mts)$/iu`.
- That default pattern recognizes `autohooks.js`, `.autohooks.js`, `auto_hooks.js`, and the supported JS/TS module extensions, matching autoload rather than inventing a domstack-only convention.
- `autoHooksPattern` customizes which files count as hook files when an app wants a narrower or different convention.
- The hook module's default export is a Fastify plugin function. It can add hooks or decorators visible to matching domstack route handlers.
- `ignore` defines the ownership boundary. Ignored subtrees are not scanned for pages, method routes, assets, templates, or domstack hook files.
- Apply `ignore` before building the domstack hook tree. Parent domstack hook scopes must not wrap routes from ignored subtrees that are expected to be owned by a sibling `@fastify/autoload` registration.
- If an ignored subtree contains its own `autohooks.js`, that ignored hook file does not participate in cascade accumulation and does not trigger `overwriteHooks`.
- `routeOptions()` remains the per-route extension point for schema, config, and route-local hooks.
- Prefer route config for behavioral overrides. For example, an inherited auth hook can inspect `request.routeOptions.config.auth === false` instead of needing to be removed in a child subtree.
- Body parser plugins are still caller-owned. Register parsers such as `@fastify/formbody` globally or in the Fastify encapsulation scope that registers the relevant domstack routes.

## Flash Messages

Flash-message storage is app-owned. `@domstack/fastify` supports the normal redirect-after-post workflow by exposing live Fastify `request`/`reply` objects, redirects, and loaders; applications can implement flash behavior with Fastify plugins, decorators, sessions, or cookies.

Example app-owned helper:

```js
ctx.request.server.flash.set(ctx.reply, 'Bookmark saved.')
return ctx.seeOther('/bookmarks/')
```

Pages or loaders can consume flash messages through the same app-defined helper:

```js
export async function load ({ request, reply }) {
  return {
    flash: request.server.flash.consume(request, reply),
  }
}
```

The README and tests include a signed-cookie example using `@fastify/cookie`. No core `ctx.flash()` API is planned for this delivery slice.

## Static Domstack Parity

`@domstack/fastify` should preserve domstack source conventions and build outputs wherever Fastify routing does not change the model.

Required parity:
- Page discovery for `page.js`, `page.md`, `page.html`, `README.md`, loose markdown pages, and drafts.
- Layouts, layout styles, and layout client bundles.
- Page styles, page client bundles, and page web workers.
- Global vars, global data, global client, and global CSS.
- Templates and template output behavior.
- `markdown-it.settings.*` and `esbuild.settings.*`.
- Colocated static asset copying.
- The `browser` export from `global.vars.*` for esbuild `define`.
- Page/template/layout introspection metadata needed by domstack pages, layouts, templates, and generated feeds/nav/sitemaps.

Deferred parity:
- Extra `--copy` directories.
- `--eject`.
- Full CLI parity beyond a programmatic build API.
- Static watch server or BrowserSync behavior.

Fastify-specific differences:
- Dynamic `page.route.js` files and method route files are registered as Fastify routes.
- Fastify process restart owns development reload.
- Callers register `@fastify/static`, body parsers, auth/session plugins, and other Fastify infrastructure.

## Fragtml Alignment

`@domstack/fastify` should align with the upstream `@domstack/static` v12 direction from <https://github.com/bcomnes/domstack/pull/260>: server-side default HTML rendering uses `fragtml`, while browser JSX runtimes such as Preact or React are caller-owned and opt-in.

This is direct `fragtml` library alignment, not a `fastify-fragtml` view-plugin integration. The Fastify view layer does not add caching or performance behavior that domstack's rendering pipeline needs, so no `fastify-fragtml` dependency or adapter is planned.

Initial requirements:
- Convert the bundled default root layout from `htm/preact` and `preact-render-to-string` to `fragtml`.
- Use `html`, `raw`, and `render` from `fragtml` in the default layout.
- Insert string page children with `raw(children)` so existing string-returning pages keep rendering as HTML instead of escaped text.
- Type the default layout around `string | HtmlResult` rather than Preact `VNode`.
- Add `fragtml` as the server-side rendering dependency.
- Remove `htm`, `preact`, and `preact-render-to-string` from runtime dependencies unless another runtime path still requires them.
- Remove default esbuild JSX settings that assume Preact, specifically `jsx: 'automatic'` and `jsxImportSource: 'preact'`.
- Keep client `.jsx` and `.tsx` support through esbuild, but require apps that use React, Preact, or another JSX runtime to configure it in `esbuild.settings.*`.
- Keep examples and docs focused on `fragtml` for server-side templates. Preact examples are still valid only when they opt into Preact locally.

Tests should cover:
- The default layout emits real `class` attributes, not Preact-only `className`.
- String page output is inserted as intended HTML through `raw(children)`.
- A client JSX/TSX bundle can still work when the app provides its own `esbuild.settings.*` JSX runtime config.
- No runtime dependency on Preact remains in the default server-side rendering path.

## Build / Watch / Runtime Separation

Server-rendered apps need predictable production behavior.

Add a build API or CLI path that can run without starting a Fastify server:

```js
import { buildDomstackFastify } from '@domstack/fastify/build.js'

await buildDomstackFastify({
  src: 'src',
  dest: 'public',
})
```

Production modes:
- `build: true` at startup: current behavior, useful for simple deployments.
- `build: false` at startup: assume `dest` already exists, register routes and use existing assets.
- CLI/build API: CI or `npm run build` generates assets before deploy.

Development modes:
- Use Fastify's normal watch/restart workflow, such as `fastify start -w`, for route, page, schema, hook, and loader changes.
- The plugin does not need an internal worker respawn or route re-registration loop in development.
- If a `watch` option remains, it should be limited to asset/static-page build convenience and should not attempt in-process route hot reload.

Runtime module loading:
- Load page modules, method route modules, hook modules, layouts, and loaders normally in the Fastify process.
- Do not implement cache-busted dynamic imports for route/view reload inside a running process.
- The process is the module cache boundary. Fastify CLI watch restarts the server when source files change.

## Type Surface

Export JSDoc-friendly types:

```js
/**
 * @import {
 *   RouteContext,
 *   RouteContextForSchema,
 *   MethodRouteFunction,
 *   MethodRouteFunctionForSchema,
 *   RouteMethod,
 *   RoutePageFunction,
 *   RoutePageContext,
 *   RenderPageOptions,
 *   RenderInnerOptions,
 *   RenderPartialOptions,
 *   PagePartialFunction,
 *   PagePartials,
 *   ResponseResult,
 *   ValidationErrorHandler,
 * } from '@domstack/fastify'
 */
```

Important distinctions:
- `RoutePageFunction` receives live Fastify `request` and `reply` plus domstack page data.
- `MethodRouteFunction` receives live Fastify `request` and `reply` plus action/render helpers.
- `RenderPageOptions.state` is per-render application state passed to page functions.
- `PagePartials` describes explicit named partial exports that can be rendered through `ctx.renderPartial()`.

Type delivery is part of the implementation, not a final documentation cleanup. Each phase that adds public API should update the JSDoc/declaration surface and include type-checking coverage.

Required public types:
- `DomstackFastifyOptions`
- `RouteMethod`
- `RouteInfo`
- `RouteContext`
- `RouteContextForSchema`
- `RoutePageContext`
- `RoutePageFunction`
- `MethodRouteFunction`
- `MethodRouteFunctionForSchema`
- `RouteOptionsHook`
- `RenderPageOptions`
- `RenderInnerOptions`
- `RenderPartialOptions`
- `PagePartialFunction`
- `PagePartials`
- `ResponseResult`
- `ValidationErrorHandler`
- `FormErrors`
- `FormFieldError`
- `LoadFunction`
- `LoadContext`

Schema typing requirements:
- Support `@fastify/type-provider-json-schema-to-ts` or equivalent `json-schema-to-ts` inference for route module schemas.
- Infer `ctx.body`, `ctx.params`, `ctx.query`, and `ctx.headers` from the route module's exported `schema` when users annotate with schema-aware helper types.
- Keep schema syntax as standard Fastify JSON Schema.
- Add `@fastify/type-provider-json-schema-to-ts` as a development/type dependency or optional peer as needed for declaration support, without adding runtime coupling.
- Document the TypeScript requirements from the type provider, including strict type checking expectations.

## Implementation Phases

### Progress Tracking

Use this section as the source of truth for implementation progress. Update the table when a phase starts or finishes, and add dated notes to the phase's local `Tracking:` block when useful.

Status values:
- `Planned` — scoped but not started.
- `In Progress` — implementation work has started.
- `Blocked` — cannot proceed without a decision, dependency, or upstream change.
- `Complete` — implementation, tests, and docs for the phase meet the exit criteria.
- `Deferred` — intentionally moved out of the current delivery slice.

| Phase | Status | PR / Branch | Notes |
|---|---|---|---|
| Prerequisite — Upstream Fragtml Alignment | Complete | local | Implemented 2026-06-07. |
| Phase 11 — Method Route Discovery | Complete | local | Includes method routes, route mapping, scoped autohooks, ignored subtrees, and formbody integration tests. |
| Phase 12 — Main-Thread Route Context | Complete | local | Adds route context, response helpers, and schema-aware types. |
| Phase 13 — Main-Thread Page Rendering | Complete | local | Dynamic Fastify rendering now uses initialized in-process `PageData`. |
| Phase 14 — Render Helpers | Complete | local | Adds page, inner, and named partial rendering helpers. |
| Phase 15 — Loader Pattern | Complete | local | Shares page data loading between GET and action responses. |
| Phase 16 — Validation and Form Utilities | Complete | local | Handles schema validation HTML responses and form error helpers. |
| Phase 17 — App-Owned Flash Example | Complete | local | App-owned `@fastify/cookie` flash pattern is documented and tested; no core flash API is planned. |
| Phase 18 — Build API | Complete | local | Separates production build from server startup. |

When updating progress, keep the detailed task lists below as the acceptance checklist. Do not mark a phase `Complete` until its exit criteria, tests, and relevant docs are done.

### Prerequisite — Upstream Fragtml Alignment

Goal: align the Fastify package with domstack v12 server-side rendering defaults before expanding the app-route API.

Tracking:
- Status: Complete
- PR / Branch: local
- Started: 2026-06-07
- Completed: 2026-06-07
- Notes: Default layout now uses `fragtml`; server-side Preact/HTM dependencies and default Preact JSX esbuild settings were removed. Caller-owned JSX runtime configuration is covered by tests and docs.

Tasks:
- Convert `lib/defaults/default.root.layout.js` to `fragtml`.
- Update package dependencies to add `fragtml` and remove default server-side Preact/HTM dependencies.
- Remove default Preact JSX runtime settings from the esbuild build options.
- Add or update tests for default layout output, raw string child rendering, and caller-owned JSX runtime configuration.
- Update README examples and package docs to describe `fragtml` defaults and opt-in JSX runtime configuration.

Exit criteria:
- `@domstack/fastify` no longer uses Preact for its default server-rendered layout.
- Existing string-returning pages still render as HTML inside the default layout.
- Browser JSX users have a documented `esbuild.settings.*` opt-in path.

### Phase 11 — Method Route Discovery

Goal: discover and register method route files.

Tracking:
- Status: Complete
- PR / Branch: local
- Started: 2026-06-07
- Completed: 2026-06-07
- Notes: Added `identifyRoutes()`, method route filenames, route param mapping, `dirNameRoutePrefix`, duplicate detection, scoped autohooks, ignored-subtree behavior, and method/form tests.

Tasks:
- Add a parallel `identifyRoutes()` pass or shared walker that returns separate `RouteData`.
- Keep `SiteData.pages` page-only.
- Add method route filename constants.
- Map method files to route paths using Fastify autoload-style route handling.
- Add autoload-compatible `routeParams` support, including `_param` and `__mixed-param` segments.
- Add autoload-compatible `dirNameRoutePrefix` support.
- Add route discovery types such as `RouteMethod` and `RouteInfo`.
- Detect duplicate routes, especially `page.route.js` + `get.route.js`.
- Discover domstack-owned `autohooks.js` files outside ignored subtrees.
- Add autoload-compatible `autoHooks`, `cascadeHooks`, `overwriteHooks`, and `autoHooksPattern` options.
- Register routes through scoped Fastify plugin instances so domstack hook files cascade to matching page route subtrees.
- Register routes with Fastify using the method from the filename.
- Add tests for each HTTP method and param route mapping.
- Add tests proving root and nested domstack hook files follow `autoHooks`, `cascadeHooks`, and `overwriteHooks` semantics.
- Add tests proving the default `autoHooksPattern` matches autoload behavior, including `autohooks.js`, `.autohooks.js`, and supported module extensions.
- Add tests proving ignored autoload-owned subtrees are untouched and ignored hook files do not reset or extend the domstack hook cascade.
- Add tests proving caller-registered `@fastify/formbody` makes `ctx.body` available to domstack method routes.

Exit criteria:
- `get.route.js` registers `GET`.
- `post.route.js` registers `POST`.
- `patch.route.js` and `delete.route.js` work under `_id` directories.
- Caller-owned body parser plugins work for domstack routes when registered in the appropriate Fastify encapsulation scope.
- Existing `page.route.js` tests still pass unchanged.

### Phase 12 — Main-Thread Route Context

Goal: give method handlers live Fastify context and generic response helpers.

Tracking:
- Status: Complete
- PR / Branch: local
- Started: 2026-06-07
- Completed: 2026-06-07
- Notes: Method handlers receive live Fastify context, convenience aliases, render helpers, response helpers, form helpers, and schema-aware JSDoc types. `type-surface.test.js` covers schema-inferred body, params, querystring, and headers.

Tasks:
- Build `RouteContext` in the main Fastify handler.
- Add public `RouteContext` and `MethodRouteFunction` types.
- Add schema-aware route context/function helper types that infer body, params, querystring, and headers from Fastify JSON Schema.
- Add response helper result types.
- Normalize returned strings/renderables to HTML.
- Respect `reply.sent`.
- Add tests for redirects, `303 See Other`, `204 No Content`, HTML, JSON, and direct `reply` usage.
- Add type tests for schema-inferred `ctx.body`, `ctx.params`, and `ctx.query`.

Exit criteria:
- Method route handlers can mutate state and return generic HTTP responses.

### Phase 13 — Main-Thread Page Rendering

Goal: render dynamic pages directly in the Fastify process.

Tracking:
- Status: Complete
- PR / Branch: local
- Started: 2026-06-07
- Completed: 2026-06-07
- Notes: Dynamic GET rendering no longer uses the render worker; Fastify process restart is the route/module cache boundary.

Tasks:
- Remove the render worker from dynamic Fastify rendering.
- Keep initialized `PageData` available to registered route handlers in the Fastify process.
- Render `page.route.js` GET requests with live Fastify `request` and `reply`.
- Add public `RoutePageContext` and `RoutePageFunction` types.
- Rely on Fastify process restart in development for ESM cache freshness.
- Add tests for a fake authenticated user or decorated request value read directly by a page.

Exit criteria:
- Dynamic pages can render app state from Fastify decorators and hooks without a serializer or worker boundary.

### Phase 14 — Render Helpers

Goal: let method handlers render pages after validation errors or mutations.

Tracking:
- Status: Complete
- PR / Branch: local
- Started: 2026-06-07
- Completed: 2026-06-07
- Notes: Added `ctx.renderPage()`, `ctx.renderInner()`, and `ctx.renderPartial()` with state, status, and headers.

Tasks:
- Add `ctx.renderPage()` using initialized in-process page data.
- Add `ctx.renderInner()` using `PageData.renderInnerPage()`.
- Add `ctx.renderPartial(name)` for explicit named partial exports from page modules.
- Add public `RenderPageOptions`, `RenderInnerOptions`, `RenderPartialOptions`, `PagePartialFunction`, and `PagePartials` types.
- Pass `state` into render calls.
- Make `state` available to page functions and partial functions.
- Add tests for failed POST rendering the GET page with status `400`.
- Add tests for rendering a named partial by name from a method route.

Exit criteria:
- A method route can re-render a page with submitted values and errors.
- A method route can render an app-owned named partial without using any client-framework-specific API.

### Phase 15 — Loader Pattern

Goal: reduce duplicated data fetching between GET pages and action failure responses.

Tracking:
- Status: Complete
- PR / Branch: local
- Started: 2026-06-07
- Completed: 2026-06-07
- Notes: `load(ctx)` runs for GET, full-page renders, inner renders, and named partial renders.

Tasks:
- Support optional `load(ctx)` export from `page.route.js`.
- Add public `LoadContext` and `LoadFunction` types.
- Pass `{ data, state }` into the default page render function.
- Run `load(ctx)` in the Fastify process with live request/reply/decorator access.
- Add helper for action routes to render a page and invoke its `load()`.
- Add tests where GET and failed POST share the same loader.

Exit criteria:
- Page data loading is reusable between GET and action routes.

### Phase 16 — Validation and Form Utilities

Goal: make schema validation and form bodies ergonomic without owning the whole form stack.

Tracking:
- Status: Complete
- PR / Branch: local
- Started: 2026-06-07
- Completed: 2026-06-07
- Notes: Added route `validationError(ctx, error)` support plus generic form error and field normalization helpers.

Tasks:
- Document `@fastify/formbody` integration.
- Add optional `validationError(ctx, error)` route export.
- Add public `ValidationErrorHandler`, `FormErrors`, and `FormFieldError` types.
- Wrap or compose route-level error handling so validation errors can render HTML before the normal handler runs.
- Preserve user-provided `routeOptions().errorHandler` for non-validation errors.
- Add form error normalization helpers.
- Add field normalization helpers.
- Add tests for schema validation failure rendering HTML through `validationError`.
- Add tests proving non-validation errors still use a user-provided `errorHandler` or Fastify default behavior.

Exit criteria:
- Routes can opt into HTML validation error responses while preserving Fastify's default behavior otherwise.

### Phase 17 — App-Owned Flash Example

Goal: support normal redirect-after-post workflows.

Tracking:
- Status: Complete
- PR / Branch: local
- Started: 2026-06-07
- Completed: 2026-06-07
- Notes: The supported boundary is app-owned flash storage built with Fastify plugins/decorators; README and tests include an `@fastify/cookie` implementation. No core `ctx.flash()` API is planned.

Tasks:
- Document app-owned flash use through live request helpers and page loaders.
- Add an example using `@fastify/cookie`.
- Add tests with a minimal signed-cookie setup.

Exit criteria:
- A POST route can set a flash message and redirect; the next GET can render and consume it.

### Phase 18 — Build API

Goal: separate production builds from server startup.

Tracking:
- Status: Complete
- PR / Branch: local
- Started: 2026-06-07
- Completed: 2026-06-07
- Notes: Added `buildDomstackFastify()` via open package subpath `@domstack/fastify/build.js` and `build: true | false | 'if-missing'` startup behavior.

Tasks:
- Extract startup build work into reusable build API.
- Add `build` plugin option with `true`, `false`, or `'if-missing'`.
- Add CLI or documented programmatic build entrypoint.
- Add tests for serving with prebuilt `dest`.
- Keep deferred static parity items (`--copy`, `--eject`, and full CLI parity) out of initial scope unless explicitly promoted.

Exit criteria:
- Production apps can build in CI and start Fastify without running esbuild/static generation at runtime.

## Documentation Plan

Add docs/examples for:
- `fragtml` default layout and server-side page/template examples.
- Opt-in Preact or React JSX runtime configuration through `esbuild.settings.*`.
- Plain form create/edit/delete flow.
- Authenticated page using Fastify decorators/hooks.
- Validation failure re-rendering a form.
- Redirect-after-post with app-owned flash.
- Partial/inner rendering with a generic progressive-enhancement client.
- Optional htmx examples showing how a client framework consumes the generic HTTP/rendering primitives.
- Production prebuild mode.

Avoid htmx-specific docs in the core package API reference. If desired, htmx examples can live as separate examples that only consume generic primitives.

## Htmx Examples as Framework-Neutral Consumers

These examples are useful because htmx is a likely consumer, but they should not change the design target. `@domstack/fastify` should not know about `htmx.org`, `HX-*` request headers, htmx response headers, swap strategies, partial tags, or any htmx-specific status behavior.

The examples should live in an app/example package and use htmx from npm:

```sh
npm install htmx.org@4.0.0-beta4
```

```js
import 'htmx.org'
```

For `@domstack/fastify`, an htmx request is just an HTTP request. The app may choose to inspect headers in its own code:

```js
function getHtmxRequest (request) {
  return {
    isHtmx: request.headers['hx-request'] === 'true',
    requestType: request.headers['hx-request-type'],
    boosted: request.headers['hx-boosted'] === 'true',
    currentUrl: request.headers['hx-current-url'],
    source: request.headers['hx-source'],
    target: request.headers['hx-target'],
  }
}
```

This helper belongs in the application or example. It should not be exported by `@domstack/fastify`.

### Example: Same POST, Plain Form or Htmx Fragment

The same colocated action can support a normal form post and an htmx post:

```html
<form
  id="bookmark-form"
  method="post"
  action="/bookmarks/"
  hx-post="/bookmarks/"
  hx-target="#bookmark-form"
  hx-status:422="target:#bookmark-form"
>
  <input name="url">
  <button type="submit">Save</button>
</form>

<ul id="bookmark-list"></ul>
<span id="bookmark-count">0</span>
```

```txt
src/pages/bookmarks/page.route.js
src/pages/bookmarks/post.route.js
```

The action can branch on representation while keeping the mutation logic shared:

```js
export default async function createBookmark (ctx) {
  const htmx = getHtmxRequest(ctx.request)
  const result = await validateBookmark(ctx.body)

  if (!result.ok) {
    if (htmx.isHtmx) {
      return ctx.renderPartial('form', {
        page: './page.route.js',
        statusCode: 422,
        state: {
          errors: result.errors,
          values: ctx.body,
        },
      })
    }

    return ctx.renderPage({
      page: './page.route.js',
      statusCode: 400,
      state: {
        errors: result.errors,
        values: ctx.body,
      },
    })
  }

  const bookmark = await ctx.server.bookmarks.create(result.value)

  if (htmx.isHtmx) {
    return ctx.html(html`
      ${BookmarkListItem({ bookmark })}
      <span id="bookmark-count" hx-swap-oob="true">
        ${await ctx.server.bookmarks.count()}
      </span>
    `)
  }

  return ctx.seeOther('/bookmarks/')
}
```

This does not require htmx integration in the framework. The generic pieces are:
- `post.route.js` colocation.
- Live `ctx.request`, `ctx.reply`, and decorators in the action.
- `ctx.renderPage()`, `ctx.renderPartial()`, `ctx.html()`, and `ctx.seeOther()`.
- Status code control.

### Example: Same Action, Multiple Partial HTML Shapes

This edge case can happen, but it should be treated carefully. It is reasonable when the server-side operation is the same and only the returned representation changes. If the behavior differs substantially, separate URLs are clearer.

Possible examples:
- A create form wants the updated form after a validation failure.
- The same create action wants a new `<li>` appended to `#bookmark-list` after success.
- A toolbar button posts to the same action but wants only `#bookmark-count`.
- A boosted/body-level request wants the full page back.

The app can use `HX-Target` and `HX-Request-Type` to choose a representation:

```js
export default async function createBookmark (ctx) {
  const htmx = getHtmxRequest(ctx.request)
  const result = await createBookmarkFromBody(ctx.body)

  if (!htmx.isHtmx) {
    return result.ok
      ? ctx.seeOther('/bookmarks/')
      : ctx.renderPage({
          page: './page.route.js',
          statusCode: 400,
          state: result.state,
        })
  }

  if (htmx.requestType === 'full') {
    return ctx.renderPage({
      page: './page.route.js',
      statusCode: result.ok ? 200 : 422,
      state: result.state,
    })
  }

  switch (htmx.target) {
    case 'form#bookmark-form':
      return ctx.renderPartial('form', {
        page: './page.route.js',
        statusCode: result.ok ? 200 : 422,
        state: result.state,
      })

    case 'ul#bookmark-list':
      return ctx.renderPartial('list', {
        page: './page.route.js',
        state: result.state,
      })

    case 'span#bookmark-count':
      return ctx.renderPartial('count', {
        page: './page.route.js',
        state: result.state,
      })

    default:
      return ctx.renderPage({
        page: './page.route.js',
        statusCode: result.ok ? 200 : 422,
        state: result.state,
      })
  }
}
```

The framework does not need to understand the target values. It only needs to make request headers available and make partial/full rendering easy for the route handler.

### Example: Multi-Target Response

Htmx supports updating multiple page regions from one response. An app can do that by returning normal HTML that htmx understands:

```js
export default async function createBookmark (ctx) {
  const result = await createBookmarkFromBody(ctx.body)

  if (!result.ok) {
    return ctx.html(html`
      <hx-partial hx-target="#bookmark-form">
        ${BookmarkForm({ errors: result.errors, values: ctx.body })}
      </hx-partial>

      <hx-partial hx-target="#flash">
        ${FlashMessage({ type: 'error', message: 'Check the form.' })}
      </hx-partial>
    `, { statusCode: 422 })
  }

  return ctx.html(html`
    <hx-partial hx-target="#bookmark-list" hx-swap="beforeend">
      ${BookmarkListItem({ bookmark: result.bookmark })}
    </hx-partial>

    <hx-partial hx-target="#bookmark-count">
      ${BookmarkCount({ count: result.count })}
    </hx-partial>

    <hx-partial hx-target="#bookmark-form">
      ${BookmarkForm({ values: {} })}
    </hx-partial>
  `)
}
```

This is intentionally just `ctx.html()`. `hx-partial`, `hx-swap-oob`, `HX-Retarget`, `HX-Trigger`, and related conventions are htmx representation details controlled by the application.

### Example: Htmx Redirects and Events

Some htmx response headers are useful after mutations. They can be expressed with normal Fastify reply APIs:

```js
export default async function deleteBookmark (ctx) {
  await ctx.server.bookmarks.delete(ctx.params.id)

  const htmx = getHtmxRequest(ctx.request)

  if (htmx.isHtmx) {
    ctx.reply.header('HX-Trigger', JSON.stringify({
      bookmarkDeleted: { id: ctx.params.id },
    }))

    return ctx.noContent()
  }

  ctx.request.server.flash.set(ctx.reply, 'Bookmark deleted.')
  return ctx.seeOther('/bookmarks/')
}
```

Do not add `ctx.htmxTrigger()`, `ctx.htmxRedirect()`, or `ctx.htmxLocation()` to `@domstack/fastify`. If an application wants those conveniences, it can define local helpers on top of `ctx.reply.header()`.

### Htmx Example Test Coverage

Example tests should prove the framework-neutral primitives are enough:
- A normal `POST /bookmarks/` receives a `303` redirect.
- An htmx `POST /bookmarks/` with `HX-Request: true` receives HTML.
- An htmx validation failure receives a form fragment with status `422`.
- The same action can return a full page when `HX-Request-Type: full`.
- The same action can return different named partials based on `HX-Target`.
- A multi-target response can be returned through plain `ctx.html()`.
- Htmx response headers can be set through `ctx.reply.header()`.

The package tests should focus on generic behavior: header access, response helpers, render helpers, status codes, and route colocation. Htmx-specific assertions should stay in examples or downstream app tests.

## Open Questions

None currently.

## Success Criteria

- Existing static and `page.route.js` behavior remains backward compatible.
- Apps can colocate GET pages and non-GET actions in the domstack source tree.
- Pages, loaders, and actions can use live Fastify request/reply/decorators in the Fastify process.
- Failed form submissions can re-render HTML with errors and submitted values.
- Successful form submissions can use normal HTTP redirects.
- No htmx-specific code lands in `@domstack/fastify`.
