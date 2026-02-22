# @domstack/fastify — Server-Rendered App Support Plan

## Goal

Add generic server-rendered application primitives to `@domstack/fastify` so it can host form-driven, progressively enhanced web apps without requiring client-side API fetches.

This is intentionally **not** an htmx integration. The plugin should not know about `HX-*` headers, swap semantics, or any client framework. The goal is to provide normal HTTP route methods, form handling, redirects, partial rendering, route-local hooks, and shared loader/action conventions that work for plain HTML forms, htmx, Turbo, fetch, or any other hypermedia client.

## Non-Goals

- Do not depend on `htmx.org`.
- Do not emit or interpret `HX-*` headers.
- Do not prescribe client-side navigation behavior.
- Do not reintroduce a client-framework requirement.
- Do not make every domstack page dynamic. `page.js`, `page.md`, and `page.html` should remain static by default.
- Do not pass live Fastify `request` / `reply` objects into the render worker. Worker-rendered pages must receive serializable request context only.

## Current State

Implemented today:
- `page.route.js` becomes a Fastify `GET` route.
- `page.js`, directory-index markdown, and directory-index HTML are pre-rendered static pages.
- Loose markdown pages get clean GET routes.
- `schema` and `routeOptions(options)` exports are read from `page.route.js`.
- Dynamic GET rendering happens in a worker thread for ESM cache isolation.
- The worker receives a serialized request object containing method, URL, params, query, and headers.

The gap:
- Only `GET` page routes are discovered.
- There is no colocated convention for `POST`, `PUT`, `PATCH`, or `DELETE`.
- Server-side form actions still need to live in manually registered Fastify routes.
- There is no generic helper for "render the same page again with errors" after a failed mutation.
- There is no generic partial/inner rendering API exposed to route handlers.
- Request decorators such as `request.user` are not available in the render worker unless explicitly serialized.

## Core Design Principle

Separate **route handlers** from **page rendering**:

- Route handlers run in the main Fastify thread and can access live `request`, `reply`, decorators, parsers, auth state, DB plugins, and hooks.
- Page rendering can continue to run in the worker for cache isolation.
- Route handlers that need HTML call a render helper, which delegates to the render worker using serializable context.

This preserves the current worker architecture while making non-GET actions practical.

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
- Existing `page.route.js` behavior remains unchanged.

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
- `renderPage()` renders a full page response through the render worker.
- `renderInner()` renders the inner page body without the root layout.
- Response helpers are generic HTTP helpers, not client-framework helpers.

## Request Context Serialization

Dynamic rendering cannot receive live Fastify objects in the worker. Add an app-level serializer hook:

```js
await fastify.register(domstackFastify, {
  src: 'src',
  dest: 'public',
  requestContext: async (request, reply) => {
    return {
      user: request.user
        ? { id: request.user.id, username: request.user.username }
        : null,
      flash: await request.consumeFlash?.(),
    }
  },
})
```

The render worker receives:

```js
{
  method,
  url,
  params,
  query,
  headers,
  context,
}
```

Page functions should read serializable app state from `request.context`, not from live decorators:

```js
export default async function ({ request }) {
  const user = request.context.user
  return user ? `Hello ${user.username}` : 'Hello'
}
```

This supports cookie-auth apps without coupling `@domstack/fastify` to a particular auth plugin.

## Generic Partial Rendering

Add rendering helpers that expose domstack's existing rendering layers:

```js
await ctx.renderPage({ page: './page.route.js', state })
await ctx.renderInner({ page: './page.route.js', state })
```

Initial scope:
- `renderPage()` returns the full layout.
- `renderInner()` returns the page body without the root layout.
- Both accept `statusCode`, `headers`, and additional serializable `state`.

Future scope:
- Named partials can be supported through explicit page exports instead of parsing HTML.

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

Named partials are generic. htmx can consume them, but so can tests, fetch clients, or any progressively enhanced form flow.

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
- Avoid guessing that plain objects are JSON unless returned through `ctx.json()` or sent through `reply` directly. This avoids confusing template/renderable objects with data payloads.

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

Optional future convenience:

```js
await fastify.register(domstackFastify, {
  src: 'src',
  dest: 'public',
  formbody: true,
})
```

If implemented, `formbody: true` should register `@fastify/formbody` only when it is available as an optional peer dependency.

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

As with `page.route.js`, `schema` and `routeOptions` changes require a server restart because routes are registered at startup.

## Flash Messages

Add optional, framework-neutral flash helpers as a later phase.

Requirements:
- Do not require a cookie plugin by default.
- If `@fastify/cookie` is present and configured, expose helpers for signed cookie-backed flash messages.
- Keep the API generic:

```js
await ctx.flash('Bookmark saved.')
return ctx.seeOther('/bookmarks/')
```

Then `requestContext()` can expose consumed flash messages to rendered pages:

```js
requestContext: async (request) => ({
  flash: await request.consumeFlash?.(),
})
```

## Build / Watch / Runtime Separation

Server-rendered apps need predictable production behavior.

Add a build API or CLI path that can run without starting a Fastify server:

```js
import { buildDomstackFastify } from '@domstack/fastify/build'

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
- `watch: true` rebuilds assets/static pages and respawns render workers.
- Route additions/removals still require restart unless route re-registration is explicitly implemented later.

## Type Surface

Export JSDoc-friendly types:

```js
/**
 * @import {
 *   RouteContext,
 *   MethodRouteFunction,
 *   RouteMethod,
 *   RequestContextSerializer,
 *   RenderPageOptions,
 *   ResponseResult,
 *   ValidationErrorHandler,
 * } from '@domstack/fastify'
 */
```

Important distinctions:
- `RoutePageFunction` receives a serializable request stand-in.
- `MethodRouteFunction` receives live Fastify `request` and `reply`.
- `RequestContextSerializer` returns serializable app state for worker-rendered pages.

## Implementation Phases

### Phase 11 — Method Route Discovery

Goal: discover and register method route files.

Tasks:
- Extend `identifyPages()` or add a parallel `identifyRoutes()` pass.
- Add method route filename constants.
- Map method files to route paths using existing `_param` segment handling.
- Detect duplicate routes, especially `page.route.js` + `get.route.js`.
- Register routes with Fastify using the method from the filename.
- Add tests for each HTTP method and param route mapping.

Exit criteria:
- `post.route.js` registers `POST`.
- `patch.route.js` and `delete.route.js` work under `_id` directories.
- Existing `page.route.js` tests still pass unchanged.

### Phase 12 — Main-Thread Route Context

Goal: give method handlers live Fastify context and generic response helpers.

Tasks:
- Build `RouteContext` in the main Fastify handler.
- Add response helper result types.
- Normalize returned strings/renderables to HTML.
- Respect `reply.sent`.
- Add tests for redirects, `303 See Other`, `204 No Content`, HTML, JSON, and direct `reply` usage.

Exit criteria:
- Method route handlers can mutate state and return generic HTTP responses.

### Phase 13 — Request Context Serialization

Goal: let apps pass serializable auth/app state into worker-rendered pages.

Tasks:
- Add `requestContext` plugin option.
- Extend `RequestData` with `context`.
- Call the serializer for dynamic GET render requests.
- Expose `request.context` in page functions.
- Add tests for a fake authenticated user serialized into a page.

Exit criteria:
- Dynamic pages can render app state that came from Fastify decorators without receiving live Fastify objects.

### Phase 14 — Render Helpers

Goal: let method handlers render pages after validation errors or mutations.

Tasks:
- Add `ctx.renderPage()` using the render worker.
- Add `ctx.renderInner()` using `PageData.renderInnerPage()`.
- Pass serializable `state` into render calls.
- Make `state` available to page functions.
- Add tests for failed POST rendering the GET page with status `400`.

Exit criteria:
- A method route can re-render a page with submitted values and errors.

### Phase 15 — Loader Pattern

Goal: reduce duplicated data fetching between GET pages and action failure responses.

Tasks:
- Support optional `load(ctx)` export from `page.route.js`.
- Pass `{ data, state }` into the default page render function.
- Add helper for action routes to render a page and invoke its `load()`.
- Add tests where GET and failed POST share the same loader.

Exit criteria:
- Page data loading is reusable between GET and action routes.

### Phase 16 — Validation and Form Utilities

Goal: make schema validation and form bodies ergonomic without owning the whole form stack.

Tasks:
- Document `@fastify/formbody` integration.
- Add optional `validationError(ctx, error)` route export.
- Add form error normalization helpers.
- Add field normalization helpers.
- Add tests for schema validation failure rendering HTML through `validationError`.

Exit criteria:
- Routes can opt into HTML validation error responses while preserving Fastify's default behavior otherwise.

### Phase 17 — Optional Flash Helpers

Goal: support normal redirect-after-post workflows.

Tasks:
- Design cookie-plugin detection.
- Add flash set/consume helpers only when compatible cookie support exists.
- Document use through `requestContext()`.
- Add tests with a minimal cookie setup.

Exit criteria:
- A POST route can set a flash message and redirect; the next GET can render and consume it.

### Phase 18 — Build API

Goal: separate production builds from server startup.

Tasks:
- Extract startup build work into reusable build API.
- Add `build` plugin option with `true`, `false`, or `'if-missing'`.
- Add CLI or documented programmatic build entrypoint.
- Add tests for serving with prebuilt `dest`.

Exit criteria:
- Production apps can build in CI and start Fastify without running esbuild/static generation at runtime.

## Documentation Plan

Add docs/examples for:
- Plain form create/edit/delete flow.
- Authenticated page using `requestContext`.
- Validation failure re-rendering a form.
- Redirect-after-post with optional flash.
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

  await ctx.flash('Bookmark deleted.')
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

1. Should `get.route.js` be supported immediately, or should `page.route.js` remain the only GET convention for now?
2. Should method route discovery be part of `SiteData`, or a separate structure to avoid overloading page terminology?
3. Should action handlers support worker isolation, or should they always run in the main Fastify thread?
4. Should plain object returns be treated as JSON, or should JSON require `ctx.json()` for safety?
5. Should `renderInner()` be public immediately, or should the first release only support full-page rendering from actions?
6. Should optional `formbody: true` be included, or should body parsing remain fully caller-owned?
7. What is the right name for serialized app state: `request.context`, `request.app`, or `request.locals`?
8. Should named partial rendering be implemented before examples, or should examples initially use only `ctx.renderInner()` and `ctx.html()`?

## Success Criteria

- Existing static and `page.route.js` behavior remains backward compatible.
- Apps can colocate GET pages and non-GET actions in the domstack source tree.
- Actions can use live Fastify request/reply/decorators.
- Pages can render serialized auth/app state without live Fastify objects.
- Failed form submissions can re-render HTML with errors and submitted values.
- Successful form submissions can use normal HTTP redirects.
- No htmx-specific code lands in `@domstack/fastify`.
