/**
 * @import { FromSchema } from 'json-schema-to-ts'
 */

import test from 'node:test'
import assert from 'node:assert'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { rm, mkdir, writeFile, readFile, readdir, symlink } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import Fastify from 'fastify'
import fastifyCookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import fastifyFormbody from '@fastify/formbody'
import domstackFastify from './index.js'
import { buildDomstackFastify } from './build.js'

const __dirname = import.meta.dirname
const fixtureSrc = join(__dirname, 'fixtures/basic/src')

test('basic fixture - root page returns HTML', async () => {
  const dest = join(__dirname, 'fixtures/basic/public-root')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'GET', url: '/' })
    assert.strictEqual(res.statusCode, 200)
    assert.match(String(res.headers['content-type']), /text\/html/)
    assert.match(res.body, /Welcome home/)
    assert.match(res.body, /Test Site/)
    assert.match(res.body, /class="safe-area-inset"/)
    assert.match(res.body, /<h1>Test Site<\/h1>/)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('basic fixture - about page (page.js) is pre-rendered as static file', async () => {
  const dest = join(__dirname, 'fixtures/basic/public-about')
  const fastify = Fastify({ logger: false })
  await fastify.register(fastifyStatic, { root: dest, prefix: '/', index: false, decorateReply: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    // File should be written to dest/ at startup
    const aboutContent = await readFile(join(dest, 'about', 'index.html'), 'utf-8')
    assert.match(aboutContent, /About/)
    assert.match(aboutContent, /Test Site/)

    // Served as a static file
    const res = await fastify.inject({ method: 'GET', url: '/about/index.html' })
    assert.strictEqual(res.statusCode, 200)
    assert.match(String(res.headers['content-type']), /text\/html/)
    assert.match(res.body, /About/)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('basic fixture - request context is available in page function', async () => {
  const dest = join(__dirname, 'fixtures/basic/public-request')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'GET', url: '/' })
    assert.match(res.body, /served by fastify: GET \//)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('basic fixture - loose markdown file is served at its stem route', async () => {
  const dest = join(__dirname, 'fixtures/basic/public-loose-md')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'GET', url: '/notes' })
    assert.strictEqual(res.statusCode, 200)
    assert.match(String(res.headers['content-type']), /text\/html/)
    assert.match(res.body, /Notes/)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('basic fixture - template is built and served as static file', async () => {
  const dest = join(__dirname, 'fixtures/basic/public-template')
  const fastify = Fastify({ logger: false })
  await fastify.register(fastifyStatic, { root: dest, prefix: '/', index: false, decorateReply: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    // Template output should be written to dest/ at startup
    const sitemapContent = await readFile(join(dest, 'sitemap'), 'utf-8')
    assert.match(sitemapContent, /urlset/)
    assert.match(sitemapContent, /sitemaps\.org/)

    // And served as a static file
    const res = await fastify.inject({ method: 'GET', url: '/sitemap' })
    assert.strictEqual(res.statusCode, 200)
    assert.match(res.body, /urlset/)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('basic fixture - static page (page.js) is pre-rendered and served as static file', async () => {
  const dest = join(__dirname, 'fixtures/basic/public-static')
  const fastify = Fastify({ logger: false })
  await fastify.register(fastifyStatic, { root: dest, prefix: '/', index: false, decorateReply: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    // File should be written to dest/ at startup (not served via a Fastify route handler)
    const staticContent = await readFile(join(dest, 'static-page', 'index.html'), 'utf-8')
    assert.match(staticContent, /statically pre-rendered/)

    // Served as a static file (needs @fastify/static registered by caller)
    const res = await fastify.inject({ method: 'GET', url: '/static-page/index.html' })
    assert.strictEqual(res.statusCode, 200)
    assert.match(res.body, /statically pre-rendered/)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('basic fixture - route params (_id → :id) are available in request.params', async () => {
  const dest = join(__dirname, 'fixtures/basic/public-params')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'GET', url: '/blog/hello-world' })
    assert.strictEqual(res.statusCode, 200)
    assert.match(String(res.headers['content-type']), /text\/html/)
    assert.match(res.body, /Blog Post: hello-world/)
    assert.match(res.body, /Test Site/)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('dynamic - route params schema: valid param renders in page', async () => {
  /**
   * blog/_id/page.route.js exports: schema = { params: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } }
   * Fastify validates the param before the page function runs.
   * @type {FromSchema<{ type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false }>}
   */
  const params = { id: 'my-post-slug' }
  const dest = join(__dirname, 'fixtures/basic/public-params-schema')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'GET', url: `/blog/${params.id}` })
    assert.strictEqual(res.statusCode, 200)
    assert.match(String(res.headers['content-type']), /text\/html/)
    assert.match(res.body, new RegExp(`Blog Post: ${params.id}`))
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('dynamic - querystring schema: valid query value renders in page', async () => {
  /**
   * greet/page.route.js exports: schema = { querystring: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } }
   * Fastify validates and coerces the query before the page function runs.
   * @type {FromSchema<{ type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false }>}
   */
  const query = { name: 'Alice' }
  const dest = join(__dirname, 'fixtures/basic/public-greet')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'GET', url: `/greet?name=${query.name}` })
    assert.strictEqual(res.statusCode, 200)
    assert.match(String(res.headers['content-type']), /text\/html/)
    assert.match(res.body, new RegExp(`Hello, ${query.name}!`))
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('dynamic - querystring schema: missing required field returns 400', async () => {
  const dest = join(__dirname, 'fixtures/basic/public-greet-400')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'GET', url: '/greet' })
    assert.strictEqual(res.statusCode, 400)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('dynamic - request headers: custom header value renders in page', async () => {
  /**
   * whoami/page.route.js reads request.headers['x-custom-agent'] and renders it.
   * No schema needed — headers are threaded through directly.
   * @type {string}
   */
  const agentValue = 'SuperBot/1.0'
  const dest = join(__dirname, 'fixtures/basic/public-whoami')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({
      method: 'GET',
      url: '/whoami',
      headers: { 'x-custom-agent': agentValue },
    })
    assert.strictEqual(res.statusCode, 200)
    assert.match(String(res.headers['content-type']), /text\/html/)
    assert.match(res.body, new RegExp(`You are: ${agentValue}`))
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('routeOptions - onSend hook adds custom response header', async () => {
  /**
   * config-page/page.route.js exports a routeOptions function that attaches an
   * onSend hook. The hook sets the x-domstack-test header on every response.
   */
  const dest = join(__dirname, 'fixtures/basic/public-config-page')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'GET', url: '/config-page' })
    assert.strictEqual(res.statusCode, 200)
    assert.strictEqual(res.headers['x-domstack-test'], 'route-options-work')
    assert.match(res.body, /Config Page/)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('routeOptions - can extend schema alongside routeOptions export', async () => {
  /**
   * greet/page.route.js exports both schema (querystring validation) and a default
   * page function. The schema export is read into baseOptions before routeOptions is
   * called — this test verifies that schema-only pages (no routeOptions export) still
   * work correctly, confirming the unified baseOptions path handles both cases.
   */
  const dest = join(__dirname, 'fixtures/basic/public-routeopts-schema')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    // Valid querystring — should render
    const res = await fastify.inject({ method: 'GET', url: '/greet?name=World' })
    assert.strictEqual(res.statusCode, 200)
    assert.match(res.body, /Hello, World!/)
    // Missing required querystring — schema should reject with 400
    const bad = await fastify.inject({ method: 'GET', url: '/greet' })
    assert.strictEqual(bad.statusCode, 400)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('get.route.js is an alias for page.route.js', async () => {
  const src = join(__dirname, 'fixtures/get-route-alias/src')
  const dest = join(__dirname, 'fixtures/get-route-alias/public')
  await rm(join(__dirname, 'fixtures/get-route-alias'), { recursive: true, force: true })
  await mkdir(src, { recursive: true })
  await writeFile(join(src, 'get.route.js'), `
export const vars = { title: 'GET Alias' }
export default function () { return '<h1>GET alias works</h1>' }
`)

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'GET', url: '/' })
    assert.strictEqual(res.statusCode, 200)
    assert.match(res.body, /GET alias works/)
  } finally {
    await fastify.close()
    await rm(join(__dirname, 'fixtures/get-route-alias'), { recursive: true, force: true })
  }
})

test('page.route.js and get.route.js in the same directory are duplicate route pages', async () => {
  const src = join(__dirname, 'fixtures/duplicate-get/src')
  const dest = join(__dirname, 'fixtures/duplicate-get/public')
  await rm(join(__dirname, 'fixtures/duplicate-get'), { recursive: true, force: true })
  await mkdir(src, { recursive: true })
  await writeFile(join(src, 'page.route.js'), 'export default function () { return \'<p>page</p>\' }')
  await writeFile(join(src, 'get.route.js'), 'export default function () { return \'<p>get</p>\' }')

  const fastify = Fastify({ logger: false })
  try {
    await assert.rejects(
      async () => {
        await fastify.register(domstackFastify, { src, dest })
        await fastify.ready()
      },
      /Page discovery failed/
    )
  } finally {
    await fastify.close()
    await rm(join(__dirname, 'fixtures/duplicate-get'), { recursive: true, force: true })
  }
})

test('method route files register HTTP methods and route params', async () => {
  const root = join(__dirname, 'fixtures/method-routes')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(join(src, 'items', '_id'), { recursive: true })
  await mkdir(join(src, 'geo', '__country-__language'), { recursive: true })

  await writeFile(join(src, 'post.route.js'), 'export default async function (ctx) { return ctx.html(\'<p>POST root</p>\') }')
  await writeFile(join(src, 'put.route.js'), 'export default async function (ctx) { return { method: ctx.request.method } }')
  await writeFile(join(src, 'head.route.js'), 'export default async function (ctx) { return ctx.noContent() }')
  await writeFile(join(src, 'options.route.js'), 'export default async function (ctx) { return ctx.json({ method: ctx.request.method }) }')
  await writeFile(join(src, 'items', '_id', 'patch.route.js'), 'export default async function (ctx) { return ctx.json({ id: ctx.params.id }) }')
  await writeFile(join(src, 'items', '_id', 'delete.route.js'), 'export default async function (ctx) { return ctx.noContent() }')
  await writeFile(join(src, 'geo', '__country-__language', 'page.route.js'), `
export const vars = { title: 'Geo' }
export default function ({ request }) {
  return \`<p>\${request.params.country}/\${request.params.language}</p>\`
}
`)

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src, dest, routeParams: true })
  await fastify.ready()
  try {
    const post = await fastify.inject({ method: 'POST', url: '/' })
    assert.strictEqual(post.statusCode, 200)
    assert.match(String(post.headers['content-type']), /text\/html/)
    assert.match(post.body, /POST root/)

    const put = await fastify.inject({ method: 'PUT', url: '/' })
    assert.deepStrictEqual(put.json(), { method: 'PUT' })

    const head = await fastify.inject({ method: 'HEAD', url: '/' })
    assert.strictEqual(head.statusCode, 204)
    assert.strictEqual(head.body, '')

    const options = await fastify.inject({ method: 'OPTIONS', url: '/' })
    assert.deepStrictEqual(options.json(), { method: 'OPTIONS' })

    const patch = await fastify.inject({ method: 'PATCH', url: '/items/abc123' })
    assert.deepStrictEqual(patch.json(), { id: 'abc123' })

    const del = await fastify.inject({ method: 'DELETE', url: '/items/abc123' })
    assert.strictEqual(del.statusCode, 204)

    const geo = await fastify.inject({ method: 'GET', url: '/geo/us-en' })
    assert.strictEqual(geo.statusCode, 200)
    assert.match(geo.body, /us\/en/)
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('caller-owned form parser, loader, render helpers, partials, and validationError work together', async () => {
  const root = join(__dirname, 'fixtures/server-rendered-form')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(join(src, 'bookmarks'), { recursive: true })

  await writeFile(join(src, 'bookmarks', 'page.route.js'), `
export const vars = { title: 'Bookmarks' }

export async function load ({ request }) {
  return { count: request.server.bookmarks.length }
}

export const partials = {
  form: ({ state }) => \`<form><p>\${state.errors?.title ?? ''}</p><input name="title" value="\${state.values?.title ?? ''}"></form>\`,
}

export default function ({ data, state }) {
  return \`<h1>Bookmarks</h1><p>count:\${data.count}</p><p>\${state.errors?.title ?? ''}</p><p>\${state.values?.title ?? ''}</p>\`
}
`)

  await writeFile(join(src, 'bookmarks', 'post.route.js'), `
export const schema = {
  body: {
    type: 'object',
    required: ['title'],
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 2 },
    },
  },
}

export function validationError (ctx, error) {
  return ctx.renderPage({
    page: './page.route.js',
    statusCode: 400,
    state: {
      errors: { title: ctx.formErrors(error).fields.title?.[0]?.message },
      values: ctx.body,
    },
  })
}

export default async function createBookmark (ctx) {
  if (ctx.body.title === 'bad') {
    return ctx.renderPartial('form', {
      page: './page.route.js',
      statusCode: 422,
      state: {
        errors: { title: 'Bad title' },
        values: ctx.body,
      },
    })
  }

  ctx.request.server.bookmarks.push(ctx.body.title)
  return ctx.seeOther('/bookmarks')
}
`)

  const fastify = Fastify({ logger: false })
  fastify.decorate('bookmarks', ['one', 'two'])
  await fastify.register(fastifyFormbody)
  await fastify.register(domstackFastify, { src, dest })
  await fastify.ready()
  try {
    const get = await fastify.inject({ method: 'GET', url: '/bookmarks' })
    assert.strictEqual(get.statusCode, 200)
    assert.match(get.body, /count:2/)

    const partial = await fastify.inject({
      method: 'POST',
      url: '/bookmarks',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'title=bad',
    })
    assert.strictEqual(partial.statusCode, 422)
    assert.match(partial.body, /Bad title/)
    assert.match(partial.body, /value="bad"/)
    assert.doesNotMatch(partial.body, /<html>/)

    const validation = await fastify.inject({
      method: 'POST',
      url: '/bookmarks',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: '',
    })
    assert.strictEqual(validation.statusCode, 400)
    assert.match(validation.body, /Bookmarks/)
    assert.match(validation.body, /count:2/)
    assert.match(validation.body, /must have required property/)

    const redirect = await fastify.inject({
      method: 'POST',
      url: '/bookmarks',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'title=ok',
    })
    assert.strictEqual(redirect.statusCode, 303)
    assert.strictEqual(redirect.headers.location, '/bookmarks')
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('full page layout receives data resolved by page load', async () => {
  const root = join(__dirname, 'fixtures/layout-load-data')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(src, { recursive: true })

  await writeFile(join(src, 'root.layout.js'), `
import html, { raw } from 'fragtml'

export default function ({ children, data, state }) {
  return html\`<!DOCTYPE html><html><head><title>\${data.context.title}</title></head><body><main>\${typeof children === 'string' ? raw(children) : children}</main><p>layout:\${data.context.title}</p><p>status:\${state.status ?? 'get'}</p></body></html>\`
}
`)

  await writeFile(join(src, 'page.route.js'), `
export const vars = { title: 'Load Data' }

export async function load ({ state }) {
  return {
    context: {
      title: state.title ?? 'Loaded Title',
    },
  }
}

export default function ({ data }) {
  return \`<h1>\${data.context.title}</h1>\`
}
`)

  await writeFile(join(src, 'post.route.js'), `
export default function (ctx) {
  return ctx.renderPage({
    state: {
      title: 'Posted Title',
      status: 'posted',
    },
  })
}
`)

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src, dest })
  await fastify.ready()
  try {
    const get = await fastify.inject({ method: 'GET', url: '/' })
    assert.strictEqual(get.statusCode, 200)
    assert.match(get.body, /<title>Loaded Title<\/title>/)
    assert.match(get.body, /<h1>Loaded Title<\/h1>/)
    assert.match(get.body, /layout:Loaded Title/)
    assert.match(get.body, /status:get/)

    const post = await fastify.inject({ method: 'POST', url: '/' })
    assert.strictEqual(post.statusCode, 200)
    assert.match(post.body, /<title>Posted Title<\/title>/)
    assert.match(post.body, /<h1>Posted Title<\/h1>/)
    assert.match(post.body, /layout:Posted Title/)
    assert.match(post.body, /status:posted/)
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('response helpers, plain object JSON, and direct reply usage are normalized', async () => {
  const root = join(__dirname, 'fixtures/response-helpers')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  for (const dir of ['redirect', 'see-other', 'no-content', 'html', 'json', 'object', 'reply']) {
    await mkdir(join(src, dir), { recursive: true })
  }

  await writeFile(join(src, 'redirect', 'post.route.js'), 'export default async function (ctx) { return ctx.redirect(\'/next\') }')
  await writeFile(join(src, 'see-other', 'post.route.js'), 'export default async function (ctx) { return ctx.seeOther(\'/next\') }')
  await writeFile(join(src, 'no-content', 'post.route.js'), 'export default async function (ctx) { return ctx.noContent() }')
  await writeFile(join(src, 'html', 'post.route.js'), 'export default async function (ctx) { return ctx.html(\'<p>html</p>\', { statusCode: 201 }) }')
  await writeFile(join(src, 'json', 'post.route.js'), 'export default async function (ctx) { return ctx.json({ ok: true }, { statusCode: 202 }) }')
  await writeFile(join(src, 'object', 'post.route.js'), 'export default async function () { return { ok: true } }')
  await writeFile(join(src, 'reply', 'post.route.js'), 'export default async function (ctx) { ctx.reply.code(201).send(\'sent\') }')

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src, dest })
  await fastify.ready()
  try {
    assert.strictEqual((await fastify.inject({ method: 'POST', url: '/redirect' })).statusCode, 302)
    assert.strictEqual((await fastify.inject({ method: 'POST', url: '/see-other' })).statusCode, 303)
    assert.strictEqual((await fastify.inject({ method: 'POST', url: '/no-content' })).statusCode, 204)

    const html = await fastify.inject({ method: 'POST', url: '/html' })
    assert.strictEqual(html.statusCode, 201)
    assert.match(String(html.headers['content-type']), /text\/html/)
    assert.match(html.body, /<p>html<\/p>/)

    const json = await fastify.inject({ method: 'POST', url: '/json' })
    assert.strictEqual(json.statusCode, 202)
    assert.deepStrictEqual(json.json(), { ok: true })

    const object = await fastify.inject({ method: 'POST', url: '/object' })
    assert.deepStrictEqual(object.json(), { ok: true })

    const reply = await fastify.inject({ method: 'POST', url: '/reply' })
    assert.strictEqual(reply.statusCode, 201)
    assert.strictEqual(reply.body, 'sent')
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('validationError preserves user routeOptions errorHandler for non-validation errors', async () => {
  const root = join(__dirname, 'fixtures/non-validation-error')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(join(src, 'boom'), { recursive: true })
  await writeFile(join(src, 'boom', 'post.route.js'), `
export function validationError (ctx) {
  return ctx.html('<p>validation</p>', { statusCode: 400 })
}

export function routeOptions (options) {
  return {
    ...options,
    errorHandler (_error, _request, reply) {
      reply.code(418).send('handled')
    },
  }
}

export default async function () {
  throw new Error('boom')
}
`)

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'POST', url: '/boom' })
    assert.strictEqual(res.statusCode, 418)
    assert.strictEqual(res.body, 'handled')
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('app-owned flash messages can use @fastify/cookie with redirects and loaders', async () => {
  const root = join(__dirname, 'fixtures/cookie-flash')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(join(src, 'bookmarks'), { recursive: true })

  await writeFile(join(src, 'bookmarks', 'page.route.js'), `
export const vars = { title: 'Bookmarks' }

export async function load ({ request, reply }) {
  return {
    flash: request.server.flash.consume(request, reply),
  }
}

export default function ({ data }) {
  return \`<h1>Bookmarks</h1><p id="flash">\${data.flash.join(' ')}</p>\`
}
`)

  await writeFile(join(src, 'bookmarks', 'post.route.js'), `
export default async function createBookmark (ctx) {
  ctx.request.server.flash.set(ctx.reply, 'Bookmark saved.')
  return ctx.seeOther('/bookmarks')
}
`)

  const flashCookieName = 'domstack_flash'
  const flashCookieOptions = {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    signed: true,
  }
  const fastify = Fastify({ logger: false })
  await fastify.register(fastifyCookie, {
    secret: 'test-cookie-secret-with-at-least-20-bytes',
  })
  fastify.decorate('flash', {
    set (/** @type {any} */ reply, /** @type {string} */ message) {
      reply.setCookie(flashCookieName, JSON.stringify([message]), flashCookieOptions)
    },
    consume (/** @type {any} */ request, /** @type {any} */ reply) {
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
  await fastify.register(domstackFastify, { src, dest })
  await fastify.ready()
  try {
    const post = await fastify.inject({ method: 'POST', url: '/bookmarks' })
    assert.strictEqual(post.statusCode, 303)
    assert.strictEqual(post.headers.location, '/bookmarks')

    const setCookie = post.headers['set-cookie']
    assert.ok(setCookie)
    const cookieHeader = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(';')[0]
    assert.ok(cookieHeader)
    assert.match(cookieHeader, new RegExp(`^${flashCookieName}=`))

    const get = await fastify.inject({
      method: 'GET',
      url: '/bookmarks',
      headers: { cookie: cookieHeader },
    })
    assert.strictEqual(get.statusCode, 200)
    assert.match(get.body, /Bookmark saved\./)
    assert.match(String(get.headers['set-cookie']), new RegExp(`${flashCookieName}=;`))
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('scoped autohooks follow exact, cascade, and overwrite semantics', async () => {
  const root = join(__dirname, 'fixtures/autohooks')
  const src = join(root, 'src')
  await rm(root, { recursive: true, force: true })
  await mkdir(join(src, 'scoped', 'child'), { recursive: true })
  await writeFile(join(src, 'autohooks.js'), `
export default async function (app) {
  app.addHook('onRequest', async request => {
    request.hooks = [...(request.hooks ?? []), 'root']
  })
}
`)
  await writeFile(join(src, 'scoped', 'autohooks.js'), `
export default async function (app) {
  app.addHook('onRequest', async request => {
    request.hooks = [...(request.hooks ?? []), 'nested']
  })
}
`)
  const hookPage = 'export default function ({ request }) { return \'<p>\' + (request.hooks ?? []).join(\',\') + \'</p>\' }'
  await writeFile(join(src, 'page.route.js'), hookPage)
  await writeFile(join(src, 'scoped', 'page.route.js'), hookPage)
  await writeFile(join(src, 'scoped', 'child', 'page.route.js'), hookPage)

  const exact = Fastify({ logger: false })
  await exact.register(domstackFastify, {
    src,
    dest: join(root, 'public-exact'),
    autoHooks: true,
  })
  await exact.ready()
  try {
    assert.match((await exact.inject('/')).body, /root/)
    assert.match((await exact.inject('/scoped')).body, /nested/)
    assert.doesNotMatch((await exact.inject('/scoped/child')).body, /root|nested/)
  } finally {
    await exact.close()
  }

  const cascade = Fastify({ logger: false })
  await cascade.register(domstackFastify, {
    src,
    dest: join(root, 'public-cascade'),
    autoHooks: true,
    cascadeHooks: true,
  })
  await cascade.ready()
  try {
    assert.match((await cascade.inject('/scoped/child')).body, /root,nested/)
  } finally {
    await cascade.close()
  }

  const overwrite = Fastify({ logger: false })
  await overwrite.register(domstackFastify, {
    src,
    dest: join(root, 'public-overwrite'),
    autoHooks: true,
    cascadeHooks: true,
    overwriteHooks: true,
  })
  await overwrite.ready()
  try {
    assert.match((await overwrite.inject('/scoped/child')).body, /nested/)
    assert.doesNotMatch((await overwrite.inject('/scoped/child')).body, /root,nested/)
  } finally {
    await overwrite.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('default autohooks pattern includes dot/cjs hooks and ignore excludes hook subtrees', async () => {
  const root = join(__dirname, 'fixtures/autohooks-pattern')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(join(src, 'ignored'), { recursive: true })
  await writeFile(join(src, '.autohooks.cjs'), `
module.exports = async function (app) {
  app.addHook('onRequest', async request => {
    request.patternHook = 'dot-cjs'
  })
}
`)
  await writeFile(join(src, 'page.route.js'), 'export default function ({ request }) { return \'<p>\' + request.patternHook + \'</p>\' }')
  await writeFile(join(src, 'ignored', 'autohooks.js'), `
export default async function (app) {
  app.addHook('onRequest', async request => {
    request.patternHook = 'ignored'
  })
}
`)
  await writeFile(join(src, 'ignored', 'page.route.js'), 'export default function ({ request }) { return \'<p>\' + request.patternHook + \'</p>\' }')

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, {
    src,
    dest,
    autoHooks: true,
    cascadeHooks: true,
    overwriteHooks: true,
    ignore: ['ignored/**'],
  })
  await fastify.ready()
  try {
    const rootRes = await fastify.inject('/')
    assert.strictEqual(rootRes.statusCode, 200)
    assert.match(rootRes.body, /dot-cjs/)

    const ignored = await fastify.inject('/ignored')
    assert.strictEqual(ignored.statusCode, 404)
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('dirNameRoutePrefix supports synchronous rewrite and false returns', async () => {
  const root = join(__dirname, 'fixtures/dirname-route-prefix')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(join(src, 'admin'), { recursive: true })
  await mkdir(join(src, 'group', 'skip'), { recursive: true })
  await writeFile(join(src, 'admin', 'page.route.js'), 'export default function () { return \'<p>admin</p>\' }')
  await writeFile(join(src, 'group', 'skip', 'page.route.js'), 'export default function () { return \'<p>skip</p>\' }')

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, {
    src,
    dest,
    dirNameRoutePrefix (_folderParent, folderName) {
      if (folderName === 'admin') return 'panel'
      if (folderName === 'skip') return false
      return folderName
    },
  })
  await fastify.ready()
  try {
    const panel = await fastify.inject('/panel')
    assert.strictEqual(panel.statusCode, 200)
    assert.match(panel.body, /admin/)

    const skipped = await fastify.inject('/group')
    assert.strictEqual(skipped.statusCode, 200)
    assert.match(skipped.body, /skip/)
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('buildDomstackFastify builds static outputs without starting a server', async () => {
  const root = join(__dirname, 'fixtures/build-api')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(src, { recursive: true })
  await writeFile(join(src, 'page.js'), `
export const vars = { title: 'Build API' }
export default function () { return '<h1>built without server</h1>' }
`)

  try {
    await buildDomstackFastify({ src, dest })
    const content = await readFile(join(dest, 'index.html'), 'utf-8')
    assert.match(content, /built without server/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('build:false starts with existing prebuilt output', async () => {
  const root = join(__dirname, 'fixtures/prebuilt-start')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(src, { recursive: true })
  await writeFile(join(src, 'page.js'), `
export const vars = { title: 'Prebuilt' }
export default function () { return '<h1>generated output</h1>' }
`)

  const fastify = Fastify({ logger: false })
  try {
    await buildDomstackFastify({ src, dest })
    await writeFile(join(dest, 'index.html'), '<h1>prebuilt marker</h1>')

    await fastify.register(fastifyStatic, { root: dest, prefix: '/', index: false, decorateReply: false })
    await fastify.register(domstackFastify, { src, dest, build: false })
    await fastify.ready()

    const res = await fastify.inject('/index.html')
    assert.strictEqual(res.statusCode, 200)
    assert.match(res.body, /prebuilt marker/)
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('package build subpath exports buildDomstackFastify', async () => {
  const root = join(__dirname, 'fixtures/package-subpath-consumer')
  const nodeModulesScope = join(root, 'node_modules/@domstack')
  const consumerFile = join(root, 'consumer.mjs')
  await rm(root, { recursive: true, force: true })
  await mkdir(nodeModulesScope, { recursive: true })
  await symlink(__dirname, join(nodeModulesScope, 'fastify'), 'dir')
  await writeFile(consumerFile, `
import { buildDomstackFastify } from '@domstack/fastify/build.js'

export const buildType = typeof buildDomstackFastify
`)

  try {
    const buildModule = await import(pathToFileURL(consumerFile).href)
    assert.strictEqual(buildModule.buildType, 'function')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('client JSX builds when the app provides esbuild JSX settings', async () => {
  const root = join(__dirname, 'fixtures/jsx-opt-in')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(src, { recursive: true })
  await writeFile(join(src, 'page.js'), `
export const vars = { title: 'JSX Opt In' }
export default function () { return '<h1>JSX opt in</h1>' }
`)
  await writeFile(join(src, 'root.layout.js'), `
export default function ({ children }) {
  return \`<!doctype html><main>\${children}</main>\`
}
`)
  await writeFile(join(src, 'client.jsx'), `
const view = <span data-test="jsx">ok</span>
globalThis.__domstackJsxType = view.type
`)
  await writeFile(join(src, 'esbuild.settings.js'), `
export default function esbuildSettings (options) {
  return {
    ...options,
    jsxFactory: 'h',
    jsxFragment: 'Fragment',
    banner: {
      ...options.banner,
      js: 'function h(type, props) { return { type, props } }',
    },
  }
}
`)

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src, dest })
  await fastify.ready()
  try {
    const files = await readdir(dest, { recursive: true })
    const clientBundle = files.find(file => /^client-[A-Z0-9a-z]+\.js$/u.test(String(file)))
    assert.ok(clientBundle)

    const bundle = await readFile(join(dest, String(clientBundle)), 'utf-8')
    assert.match(bundle, /function h\(type, props\)/)
    assert.match(bundle, /__domstackJsxType/)
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('page.route.js respects direct reply sends', async () => {
  const root = join(__dirname, 'fixtures/page-direct-reply')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(src, { recursive: true })
  await writeFile(join(src, 'page.route.js'), `
export const vars = { title: 'Redirect' }
export default function ({ reply }) {
  reply.redirect('/login')
  return ''
}
`)

  const fastify = Fastify({ logger: false })
  try {
    await fastify.register(domstackFastify, { src, dest })
    await fastify.ready()

    const res = await fastify.inject('/')
    assert.strictEqual(res.statusCode, 302)
    assert.strictEqual(res.headers.location, '/login')
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('page.route.js respects direct reply sends from load', async () => {
  const root = join(__dirname, 'fixtures/load-direct-reply')
  const src = join(root, 'src')
  const dest = join(root, 'public')
  await rm(root, { recursive: true, force: true })
  await mkdir(src, { recursive: true })
  await writeFile(join(src, 'page.route.js'), `
export const vars = { title: 'Load Redirect' }
export function load ({ reply }) {
  reply.redirect('/login')
}
export default function () {
  return '<p>should not render</p>'
}
`)

  const fastify = Fastify({ logger: false })
  try {
    await fastify.register(domstackFastify, { src, dest })
    await fastify.ready()

    const res = await fastify.inject('/')
    assert.strictEqual(res.statusCode, 302)
    assert.strictEqual(res.headers.location, '/login')
    assert.strictEqual(res.body, '')
  } finally {
    await fastify.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('watch mode - dynamic route modules require process restart after file change', async () => {
  const watchSrc = join(__dirname, 'fixtures/watch-src')
  const watchDest = join(__dirname, 'fixtures/watch-public')
  const pageFile = join(watchSrc, 'page.route.js')

  await rm(watchSrc, { recursive: true, force: true })
  await rm(watchDest, { recursive: true, force: true })
  await mkdir(watchSrc, { recursive: true })
  await writeFile(pageFile, `
export const vars = { title: 'Watch Test' }
export default async function () { return '<p>version one</p>' }
`)

  // On macOS, FSEvents can deliver file-creation events with a short delay.
  // Sleep briefly so chokidar treats these files as pre-existing (ignoreInitial)
  // rather than detecting them as new additions after the watcher starts.
  await sleep(100)

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: watchSrc, dest: watchDest, watch: true })
  await fastify.ready()

  try {
    // Initial render
    const res1 = await fastify.inject({ method: 'GET', url: '/' })
    assert.match(res1.body, /version one/, 'initial render should show version one')

    // Modify the page.route.js file. The plugin no longer respawns an internal
    // render worker; Fastify process restart is the cache boundary for routes.
    await writeFile(pageFile, `
export const vars = { title: 'Watch Test' }
export default async function () { return '<p>version two</p>' }
`)

    // Wait for chokidar debounce.
    await sleep(800)

    const res2 = await fastify.inject({ method: 'GET', url: '/' })
    assert.match(res2.body, /version one/, 'route module changes need a Fastify process restart')
  } finally {
    await fastify.close()
    await rm(watchSrc, { recursive: true, force: true })
    await rm(watchDest, { recursive: true, force: true })
  }
})

test('watch mode - global.vars changes require process restart for dynamic pages', async () => {
  const watchSrc = join(__dirname, 'fixtures/watch-src-globalvars')
  const watchDest = join(__dirname, 'fixtures/watch-public-globalvars')
  const pageFile = join(watchSrc, 'page.route.js')
  const globalVarsFile = join(watchSrc, 'global.vars.js')

  await rm(watchSrc, { recursive: true, force: true })
  await rm(watchDest, { recursive: true, force: true })
  await mkdir(watchSrc, { recursive: true })
  await writeFile(pageFile, `
export const vars = { title: 'Home' }
export default async function (/** @type {any} */ { vars }) { return \`<h1>\${vars.siteName}</h1>\` }
`)
  await writeFile(globalVarsFile, 'export default { siteName: \'SiteV1\' }')

  await sleep(100)

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: watchSrc, dest: watchDest, watch: true })
  await fastify.ready()

  try {
    const res1 = await fastify.inject({ method: 'GET', url: '/' })
    assert.match(res1.body, /SiteV1/, 'initial render should show SiteV1')

    // Change global.vars → triggers full rebuild
    await writeFile(globalVarsFile, 'export default { siteName: \'SiteV2\' }')

    await sleep(800)

    const res2 = await fastify.inject({ method: 'GET', url: '/' })
    assert.match(res2.body, /SiteV1/, 'dynamic page module vars need a Fastify process restart')
  } finally {
    await fastify.close()
    await rm(watchSrc, { recursive: true, force: true })
    await rm(watchDest, { recursive: true, force: true })
  }
})

test('watch mode - template file change triggers template rebuild', async () => {
  const watchSrc = join(__dirname, 'fixtures/watch-src-template')
  const watchDest = join(__dirname, 'fixtures/watch-public-template')
  const pageFile = join(watchSrc, 'page.js')
  const templateFile = join(watchSrc, 'feed.template.js')

  await rm(watchSrc, { recursive: true, force: true })
  await rm(watchDest, { recursive: true, force: true })
  await mkdir(watchSrc, { recursive: true })
  await writeFile(pageFile, `
export const vars = { title: 'Home' }
export default async function () { return '<p>home</p>' }
`) // page.js = static, fine for template test (no inject needed)
  await writeFile(templateFile, 'export default async function () { return \'feed-v1\' }')

  await sleep(100)

  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: watchSrc, dest: watchDest, watch: true })
  await fastify.ready()

  try {
    const feedContent1 = await readFile(join(watchDest, 'feed'), 'utf-8')
    assert.match(feedContent1, /feed-v1/, 'initial template should contain feed-v1')

    // Change template file → triggers templateOnlyRebuild
    await writeFile(templateFile, 'export default async function () { return \'feed-v2\' }')

    await sleep(800)

    const feedContent2 = await readFile(join(watchDest, 'feed'), 'utf-8')
    assert.match(feedContent2, /feed-v2/, 'after template change should contain feed-v2')
  } finally {
    await fastify.close()
    await rm(watchSrc, { recursive: true, force: true })
    await rm(watchDest, { recursive: true, force: true })
  }
})
