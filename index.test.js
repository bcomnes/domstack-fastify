/**
 * @import { FromSchema } from 'json-schema-to-ts'
 */

import test from 'node:test'
import assert from 'node:assert'
import { join } from 'node:path'
import { rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import domstackFastify from './index.js'

const __dirname = import.meta.dirname
const fixtureSrc = join(__dirname, 'test/fixtures/basic/src')

test('basic fixture - root page returns HTML', async () => {
  const dest = join(__dirname, 'test/fixtures/basic/public-root')
  const fastify = Fastify({ logger: false })
  await fastify.register(domstackFastify, { src: fixtureSrc, dest })
  await fastify.ready()
  try {
    const res = await fastify.inject({ method: 'GET', url: '/' })
    assert.strictEqual(res.statusCode, 200)
    assert.match(String(res.headers['content-type']), /text\/html/)
    assert.match(res.body, /Welcome home/)
    assert.match(res.body, /Test Site/)
  } finally {
    await fastify.close()
    await rm(dest, { recursive: true, force: true })
  }
})

test('basic fixture - about page (page.js) is pre-rendered as static file', async () => {
  const dest = join(__dirname, 'test/fixtures/basic/public-about')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-request')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-loose-md')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-template')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-static')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-params')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-params-schema')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-greet')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-greet-400')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-whoami')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-config-page')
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
  const dest = join(__dirname, 'test/fixtures/basic/public-routeopts-schema')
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

test('watch mode - render worker respawns on page file change', async () => {
  const watchSrc = join(__dirname, 'test/fixtures/watch-src')
  const watchDest = join(__dirname, 'test/fixtures/watch-public')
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

    // Modify the page.route.js file — chokidar detects and triggers worker respawn
    await writeFile(pageFile, `
export const vars = { title: 'Watch Test' }
export default async function () { return '<p>version two</p>' }
`)

    // Wait for chokidar debounce + worker respawn
    await sleep(800)

    const res2 = await fastify.inject({ method: 'GET', url: '/' })
    assert.match(res2.body, /version two/, 'after file change should show version two')
  } finally {
    await fastify.close()
    await rm(watchSrc, { recursive: true, force: true })
    await rm(watchDest, { recursive: true, force: true })
  }
})

test('watch mode - global.vars change triggers full rebuild', async () => {
  const watchSrc = join(__dirname, 'test/fixtures/watch-src-globalvars')
  const watchDest = join(__dirname, 'test/fixtures/watch-public-globalvars')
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
    assert.match(res2.body, /SiteV2/, 'after global.vars change should show SiteV2')
  } finally {
    await fastify.close()
    await rm(watchSrc, { recursive: true, force: true })
    await rm(watchDest, { recursive: true, force: true })
  }
})

test('watch mode - template file change triggers template rebuild', async () => {
  const watchSrc = join(__dirname, 'test/fixtures/watch-src-template')
  const watchDest = join(__dirname, 'test/fixtures/watch-public-template')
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
