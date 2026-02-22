/**
 * @domstack/fastify
 *
 * A Fastify plugin that brings the domstack page/layout/variable-cascade system
 * into a Fastify server. Pages can access the full Fastify request/reply context
 * alongside the domstack variable cascade.
 *
 * Rendering uses a worker thread (render-worker.js) so that each rebuild spawns
 * a fresh worker — giving us ESM module cache isolation without restarting the
 * entire Fastify process. This is the same strategy domstack uses for buildPages().
 */

/**
 * @import { FastifyPluginAsync, FastifyRequest } from 'fastify'
 * @import { BuildContext } from 'esbuild'
 * @import { SiteData } from './lib/identify-pages.js'
 * @import { RequestData } from './lib/build-pages/index.js'
 */

import { resolve, join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import fp from 'fastify-plugin'
import chokidar from 'chokidar'
import {
  identifyPages,
  jsRoutePageNames,
  layoutSuffixs,
  layoutStyleSuffix,
  templateSuffixs,
  globalVarsNames,
  globalDataNames,
  esbuildSettingsNames,
  markdownItSettingsNames,
  pageClientNames,
  layoutClientSuffixs,
  globalClientNames,
  globalStyleNames,
  pageStyleName,
  pageWorkerSuffixs,
} from './lib/identify-pages.js'
import { buildEsbuild, buildEsbuildWatch } from './lib/build-esbuild/index.js'
import { buildStatic } from './lib/build-static/index.js'
import { initPages, buildTemplates, buildStaticPages } from './lib/build-pages/index.js'

const __dirname = import.meta.dirname
const RENDER_WORKER_PATH = join(__dirname, 'lib/build-pages/render-worker.js')

/**
 * Convert a domstack page path + outputName to a Fastify route URL.
 * - Directory index pages (outputName === 'index.html'): path only, e.g. '' → '/', 'about' → '/about'
 * - Loose markdown pages (outputName === 'intro.html'): path + stem, e.g. 'notes'+'intro.html' → '/notes/intro'
 * - Directory segments starting with '_' become ':param' (fastify-autoload convention)
 *
 * @param {string} pagePath - Relative directory path from src root (e.g. '', 'about', 'blog/_id')
 * @param {string} [outputName] - Output filename (e.g. 'index.html', 'intro.html'). Defaults to 'index.html'.
 * @returns {string} Fastify route URL (e.g. '/', '/about', '/blog/:id', '/notes/intro')
 */
function pagePathToRoute (pagePath, outputName = 'index.html') {
  const applyParams = (/** @type {string} */ segment) => segment.startsWith('_') ? `:${segment.slice(1)}` : segment

  const stem = outputName !== 'index.html' ? outputName.replace(/\.html$/, '') : null

  const segments = pagePath
    ? pagePath.split('/').map(applyParams)
    : []

  if (stem) segments.push(stem)

  return segments.length > 0 ? `/${segments.join('/')}` : '/'
}

/**
 * Extract a serializable RequestData from a live FastifyRequest.
 *
 * @param {FastifyRequest} request
 * @returns {RequestData}
 */
function serializeRequest (request) {
  return {
    method: request.method,
    url: request.url,
    params: /** @type {Record<string, string>} */ (request.params ?? {}),
    query: /** @type {Record<string, string>} */ (request.query ?? {}),
    headers: /** @type {Record<string, string | string[]>} */ (request.headers ?? {}),
  }
}

/**
 * A single render worker wrapper. Handles concurrent renders via per-request IDs.
 *
 * The worker runs initPages() once at startup (fresh ESM module cache).
 * To bust the cache after a file change, terminate this worker and create a new one.
 */
class RenderWorker {
  /** @type {Worker} */
  #worker
  /** @type {Map<string, { resolve: (html: string) => void, reject: (err: Error) => void }>} */
  #pending = new Map()
  /** @type {boolean} */
  #terminated = false
  /** @type {number} */
  #nextId = 0

  /**
   * @param {string} src
   * @param {SiteData} siteData
   */
  constructor (src, siteData) {
    this.#worker = new Worker(RENDER_WORKER_PATH, {
      workerData: { src, siteData },
    })

    this.#worker.on('message', (msg) => {
      if (msg.type !== 'render-result') return
      const pending = this.#pending.get(msg.id)
      if (!pending) return
      this.#pending.delete(msg.id)
      if (msg.error) {
        const err = new Error(msg.error)
        if (msg.stack) err.stack = msg.stack
        pending.reject(err)
      } else {
        pending.resolve(msg.html)
      }
    })

    this.#worker.on('error', (/** @type {Error} */ err) => {
      for (const pending of this.#pending.values()) pending.reject(err)
      this.#pending.clear()
    })
  }

  /**
   * Render a page and return the HTML string.
   *
   * @param {string} pagePath
   * @param {RequestData} requestData
   * @returns {Promise<string>}
   */
  render (pagePath, requestData) {
    if (this.#terminated) throw new Error('RenderWorker has been terminated')
    const id = String(this.#nextId++)
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject })
      this.#worker.postMessage({ type: 'render', id, pagePath, requestData })
    })
  }

  /**
   * Terminate the worker. All pending renders will be rejected.
   * @returns {Promise<number>}
   */
  terminate () {
    this.#terminated = true
    const err = new Error('RenderWorker terminated (rebuild in progress)')
    for (const pending of this.#pending.values()) pending.reject(err)
    this.#pending.clear()
    return this.#worker.terminate()
  }
}

/**
 * @typedef {object} DomstackFastifyOptions
 * @property {string} src - Path to the domstack source directory
 * @property {string} dest - Path to the output directory for client bundles and static assets
 * @property {string} [prefix] - URL prefix for all page routes (e.g. '/app'). Static assets always serve from '/'.
 * @property {string[]} [ignore] - Patterns to ignore during page discovery
 * @property {boolean} [buildDrafts] - Whether to include draft pages
 * @property {string[]} [target] - esbuild target environments
 * @property {boolean} [watch] - Enable watch mode (rebuild on file changes)
 */

/**
 * Domstack Fastify plugin.
 *
 * On startup:
 * 1. Discovers pages, layouts, and global files in `src`
 * 2. Runs esbuild to bundle client JS/CSS into `dest`
 * 3. Copies static assets from `src` to `dest`
 * 4. Spawns a render worker (isolated ESM cache) for page rendering
 * 5. Registers a GET route for each page
 * 6. (If watch: true) starts chokidar + esbuild watch, replaces worker on changes
 *
 * @type {FastifyPluginAsync<DomstackFastifyOptions>}
 */
async function domstackFastifyPlugin (fastify, opts) {
  const src = resolve(opts.src)
  const dest = resolve(opts.dest)
  const watchMode = opts.watch ?? false
  const routePrefix = opts.prefix ? opts.prefix.replace(/\/+$/, '') : ''

  await mkdir(dest, { recursive: true })

  fastify.log.info(`[domstack] src: ${src}`)
  fastify.log.info(`[domstack] dest: ${dest}`)

  // ── 1. Discover pages ────────────────────────────────────────────────────
  let siteData = await identifyPages(src, {
    ignore: opts.ignore,
    buildDrafts: opts.buildDrafts ?? false,
  })

  for (const warning of siteData.warnings) {
    fastify.log.warn(`[domstack] ${warning.code}: ${warning.message}`)
  }
  if (siteData.errors.length > 0) {
    for (const err of siteData.errors) {
      fastify.log.error(`[domstack] Page discovery error: ${err.message}`)
    }
    throw new Error(`[domstack] Page discovery failed with ${siteData.errors.length} error(s)`)
  }

  fastify.log.info(`[domstack] Discovered ${siteData.pages.length} pages, ${Object.keys(siteData.layouts).length} layouts, ${siteData.templates.length} templates`)

  // ── 2. esbuild ──────────────────────────────────────────────────────────
  /** @type {BuildContext | null} */
  let esbuildContext = null

  const hasClientBundles = () =>
    siteData.pages.some(p => p.clientBundle || p.pageStyle) ||
    siteData.globalClient ||
    siteData.globalStyle ||
    Object.values(siteData.layouts).some(l => l.layoutClient || l.layoutStyle)

  if (watchMode) {
    if (hasClientBundles()) {
      fastify.log.info('[domstack] Starting esbuild watch...')
      const result = await buildEsbuildWatch(src, dest, siteData, opts, {
        onEnd: () => { fastify.log.info('[domstack] esbuild rebuild complete') }
      })
      esbuildContext = result.context
    }
  } else {
    if (hasClientBundles()) {
      fastify.log.info('[domstack] Building client bundles...')
      const esbuildResult = await buildEsbuild(src, dest, siteData, opts)
      if (esbuildResult.errors.length > 0) {
        for (const err of esbuildResult.errors) {
          fastify.log.error(`[domstack] esbuild error: ${JSON.stringify(err)}`)
        }
      }
      fastify.log.info('[domstack] Client bundles built.')
    }
  }

  // ── 3. Copy static assets ───────────────────────────────────────────────
  await buildStatic(src, dest, siteData, opts)

  // ── 4. Spawn render worker ───────────────────────────────────────────────
  // The worker runs initPages() internally with a fresh ESM module cache.
  // To bust the cache after a file change, we terminate and respawn the worker.
  let renderWorker = new RenderWorker(src, siteData)
  fastify.log.info('[domstack] Render worker started.')

  // ── 4b. Static pages + templates (main-thread rendering) ─────────────────
  // Both static page pre-rendering and templates run in the main thread at
  // startup (and on watch rebuilds). We call initPages() once here to get
  // the full initialized PageData[] — separate from the render worker's copy.
  //
  // Static pages: MD/HTML pages and JS pages with `export const dynamic = false`
  // are pre-rendered to dest/ and served as static files. No Fastify route is
  // registered for them — @fastify/static handles serving them.
  //
  // Templates: run once, write arbitrary output files to dest/.
  fastify.log.info('[domstack] Pre-rendering static pages and building templates...')
  const mainThreadInitResult = await initPages(siteData)

  /** @type {Set<string>} */
  let staticPageFilepaths = new Set()

  if (mainThreadInitResult.errors.length > 0) {
    for (const err of mainThreadInitResult.errors) {
      fastify.log.error(`[domstack] Init error: ${err.message}`)
    }
  } else {
    const { pages: mainPages, globalVars } = mainThreadInitResult

    const [staticResult, templateErrors] = await Promise.all([
      buildStaticPages(dest, mainPages),
      buildTemplates(dest, siteData, globalVars, mainPages),
    ])

    staticPageFilepaths = staticResult.staticFilepaths
    for (const err of staticResult.errors) {
      fastify.log.error(`[domstack] Static page error: ${err.message}`)
    }
    for (const err of templateErrors) {
      fastify.log.error(`[domstack] Template build error: ${err.message}`)
    }

    fastify.log.info(`[domstack] ${staticPageFilepaths.size} static page(s) pre-rendered, ${siteData.templates.length} template(s) built.`)
  }

  // ── 5. Register routes ───────────────────────────────────────────────────
  // Only page.route.js (type === 'route') and loose markdown pages get Fastify routes.
  // All other pages (page.js, directory-index MD/HTML) are pre-rendered static files.
  for (const pageInfo of siteData.pages) {
    // Static pages: served from dest/ by @fastify/static, no route needed.
    if (pageInfo.type !== 'route' && !(pageInfo.type === 'md' && pageInfo.outputName !== 'index.html')) {
      fastify.log.info(`[domstack] Static: ${pageInfo.pageFile.relname} → ${pageInfo.outputRelname}`)
      continue
    }

    const route = routePrefix + pagePathToRoute(pageInfo.path, pageInfo.outputName)
    fastify.log.info(`[domstack] Route: GET ${route} → ${pageInfo.pageFile.relname}`)

    // Use the page file's absolute filepath as the unique identifier sent to the render worker.
    // pageInfo.path alone is not unique — multiple pages (e.g. page.route.js + notes.md) can share a path.
    const pageFilepath = pageInfo.pageFile.filepath

    // Read optional `schema` and `routeOptions` exports from route page files.
    /** @type {Record<string, any>} */
    let baseOptions = {}
    if (pageInfo.type === 'route') {
      const pageModule = await import(pageFilepath)
      if (pageModule.schema && typeof pageModule.schema === 'object') {
        baseOptions['schema'] = pageModule.schema
      }
      if (typeof pageModule.routeOptions === 'function') {
        baseOptions = (await pageModule.routeOptions(baseOptions)) ?? baseOptions
      }
    }

    const handler = async (/** @type {FastifyRequest} */ request, /** @type {any} */ reply) => {
      const requestData = serializeRequest(request)
      const html = await renderWorker.render(pageFilepath, requestData)
      return reply.type('text/html').send(html)
    }
    if (Object.keys(baseOptions).length > 0) {
      fastify.get(route, baseOptions, handler)
    } else {
      fastify.get(route, handler)
    }
  }

  // ── 6. Watch mode ────────────────────────────────────────────────────────
  if (watchMode) {
    fastify.log.info('[domstack] Watch mode enabled.')

    /** @type {Promise<void>} */
    let buildLock = Promise.resolve()
    const enqueue = (/** @type {() => Promise<void>} */ fn) => {
      buildLock = buildLock.then(() => fn().catch(err => {
        fastify.log.error(`[domstack] Watch rebuild error: ${err.message}`)
      }))
    }

    /**
     * Rebuild the esbuild context from scratch (for structural changes).
     */
    const restartEsbuild = async () => {
      if (esbuildContext) {
        await esbuildContext.dispose()
        esbuildContext = null
      }
      if (hasClientBundles()) {
        const result = await buildEsbuildWatch(src, dest, siteData, opts, {
          onEnd: () => { fastify.log.info('[domstack] esbuild rebuild complete') }
        })
        esbuildContext = result.context
      }
    }

    /**
     * Respawn the render worker with current siteData.
     * The new worker re-imports all modules fresh (ESM cache busted).
     */
    const respawnWorker = async () => {
      await renderWorker.terminate()
      renderWorker = new RenderWorker(src, siteData)
      fastify.log.info('[domstack] Render worker respawned (modules re-imported).')
    }

    /**
     * Re-render static pages and re-run templates in the main thread.
     * Called initPages() once to get fresh globalVars + pages for both.
     */
    const rebuildMainThread = async () => {
      const initResult = await initPages(siteData)
      if (initResult.errors.length > 0) {
        for (const err of initResult.errors) fastify.log.error(`[domstack] Init error: ${err.message}`)
        return
      }
      const { pages: mainPages, globalVars } = initResult
      const [staticResult, templateErrors] = await Promise.all([
        buildStaticPages(dest, mainPages),
        buildTemplates(dest, siteData, globalVars, mainPages),
      ])
      staticPageFilepaths = staticResult.staticFilepaths
      for (const err of staticResult.errors) fastify.log.error(`[domstack] Static page error: ${err.message}`)
      for (const err of templateErrors) fastify.log.error(`[domstack] Template build error: ${err.message}`)
    }

    /**
     * Full rebuild: re-identify pages, restart esbuild, respawn worker, rebuild main thread outputs.
     * Used for structural changes (add/unlink files, global.vars changes, etc.)
     */
    const fullRebuild = async () => {
      fastify.log.info('[domstack] Full rebuild triggered...')
      siteData = await identifyPages(src, { ignore: opts.ignore, buildDrafts: opts.buildDrafts ?? false })
      if (siteData.errors.length > 0) {
        for (const err of siteData.errors) fastify.log.error(`[domstack] ${err.message}`)
        return
      }
      await restartEsbuild()
      await buildStatic(src, dest, siteData, opts)
      await Promise.all([respawnWorker(), rebuildMainThread()])
      fastify.log.info('[domstack] Full rebuild complete.')
    }

    /**
     * Page-only rebuild: respawn worker + re-render static pages + rebuild templates.
     * esbuild is not restarted.
     */
    const pageRebuild = async () => {
      fastify.log.info('[domstack] Page rebuild triggered...')
      await Promise.all([respawnWorker(), rebuildMainThread()])
      fastify.log.info('[domstack] Page rebuild complete.')
    }

    /**
     * Template/static-only rebuild: re-render static pages and templates without touching the render worker.
     */
    const templateOnlyRebuild = async () => {
      fastify.log.info('[domstack] Template rebuild triggered...')
      await rebuildMainThread()
      fastify.log.info('[domstack] Template rebuild complete.')
    }

    // Build esbuild entry point set for quick lookup
    const buildEsbuildEntryPoints = () => {
      /** @type {Set<string>} */
      const set = new Set()
      if (siteData.globalClient) set.add(siteData.globalClient.filepath)
      if (siteData.globalStyle) set.add(siteData.globalStyle.filepath)
      for (const page of siteData.pages) {
        if (page.clientBundle) set.add(page.clientBundle.filepath)
        if (page.pageStyle) set.add(page.pageStyle.filepath)
        if (page.workers) {
          for (const w of Object.values(page.workers)) set.add(w.filepath)
        }
      }
      for (const layout of Object.values(siteData.layouts)) {
        if (layout.layoutClient) set.add(layout.layoutClient.filepath)
        if (layout.layoutStyle) set.add(layout.layoutStyle.filepath)
      }
      return set
    }

    let esbuildEntryPoints = buildEsbuildEntryPoints()

    // Chokidar watches src/ for changes to JS/CSS/HTML/MD files
    const watcher = chokidar.watch(src, {
      ignored: (filePath, stats) =>
        Boolean(stats?.isFile() && !/\.(js|mjs|cjs|ts|mts|cts|css|html|md)$/.test(filePath)),
      persistent: true,
      atomic: 300,
      ignoreInitial: true,
    })

    await once(watcher, 'ready')
    fastify.log.info('[domstack] File watcher ready.')

    const handleChange = async (/** @type {string} */ changedPath) => {
      const base = changedPath.split('/').pop() ?? ''

      // global.vars.* or esbuild.settings.* → full rebuild
      if (globalVarsNames.some(n => base === n) || esbuildSettingsNames.some(n => base === n)) {
        fastify.log.info(`[domstack] "${base}" changed → full rebuild`)
        return fullRebuild()
      }

      // template files → template-only rebuild (no page render worker respawn needed)
      if (templateSuffixs.some(s => base.endsWith(s))) {
        fastify.log.info(`[domstack] "${base}" changed → template rebuild`)
        return templateOnlyRebuild()
      }

      // global.data.*, page files, route page files, layout files, markdown-it settings → page rebuild (worker respawn + templates)
      if (
        globalDataNames.some(n => base === n) ||
        markdownItSettingsNames.some(n => base === n) ||
        layoutSuffixs.some(s => base.endsWith(s)) ||
        jsRoutePageNames.some(n => base === n) ||
        !esbuildEntryPoints.has(changedPath) // any non-esbuild src file
      ) {
        fastify.log.info(`[domstack] "${base}" changed → page rebuild`)
        return pageRebuild()
      }

      // esbuild entry points: esbuild's own watcher handles rebundling, no worker respawn needed
      fastify.log.info(`[domstack] "${base}" changed → esbuild will rebundle`)
    }

    const handleAddUnlink = async (/** @type {string} */ changedPath) => {
      const base = changedPath.split('/').pop() ?? ''
      const isEsbuildEntry = (
        pageClientNames.includes(base) ||
        layoutClientSuffixs.some(s => base.endsWith(s)) ||
        base.endsWith(layoutStyleSuffix) ||
        pageWorkerSuffixs.some(s => base.endsWith(s)) ||
        globalClientNames.includes(base) ||
        globalStyleNames.includes(base) ||
        base === pageStyleName
      )
      const isTemplate = templateSuffixs.some(s => base.endsWith(s))

      if (isEsbuildEntry) {
        fastify.log.info(`[domstack] "${base}" added/removed → restarting esbuild + page rebuild`)
        siteData = await identifyPages(src, { ignore: opts.ignore, buildDrafts: opts.buildDrafts ?? false })
        esbuildEntryPoints = buildEsbuildEntryPoints()
        await restartEsbuild()
        await Promise.all([respawnWorker(), rebuildMainThread()])
      } else if (isTemplate) {
        fastify.log.info(`[domstack] "${base}" added/removed → template rebuild`)
        siteData = await identifyPages(src, { ignore: opts.ignore, buildDrafts: opts.buildDrafts ?? false })
        await templateOnlyRebuild()
      } else {
        fastify.log.info(`[domstack] "${base}" added/removed → full rebuild`)
        await fullRebuild()
        esbuildEntryPoints = buildEsbuildEntryPoints()
      }
    }

    watcher.on('change', path => enqueue(() => handleChange(path)))
    watcher.on('add', path => enqueue(() => handleAddUnlink(path)))
    watcher.on('unlink', path => enqueue(() => handleAddUnlink(path)))
    watcher.on('error', (err) => fastify.log.error(`[domstack] Watcher error: ${err instanceof Error ? err.message : String(err)}`))

    // Clean up on fastify close
    fastify.addHook('onClose', async () => {
      await watcher.close()
      if (esbuildContext) await esbuildContext.dispose()
      await renderWorker.terminate()
    })
  } else {
    // Non-watch mode: clean up worker on fastify close
    fastify.addHook('onClose', async () => {
      await renderWorker.terminate()
    })
  }
}

export default fp(domstackFastifyPlugin, {
  fastify: '>=4',
  name: '@domstack/fastify',
})
