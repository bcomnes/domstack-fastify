/**
 * @import { BuilderOptions } from './page-builders/page-writer.js'
 * @import { SiteData } from '../identify-pages.js'
 * @import { InternalLayoutFunction } from './page-data.js'
 */

import { join } from 'path'
import { writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import pMap from 'p-map'
import { cpus } from 'os'
import { keyBy } from '../helpers/key-by.js'
import { resolveVars, resolveGlobalData } from './resolve-vars.js'
import { pageBuilders, templateBuilder } from './page-builders/index.js'
import { PageData, resolveLayout } from './page-data.js'

const MAX_CONCURRENCY = Math.min(cpus().length, 24)

const __dirname = import.meta.dirname

export { pageBuilders }

/**
 * Parameters passed to a global.data.js default export function.
 * @typedef {object} GlobalDataFunctionParams
 * @property {PageData<any, any, any>[]} pages - Fully initialized PageData instances for all pages.
 */

/**
 * Synchronous global.data function.
 * @template {Record<string, any>} [T=Record<string, any>]
 * @callback GlobalDataFunction
 * @param {GlobalDataFunctionParams} params
 * @returns {T | Promise<T>}
 */

/**
 * @template {Record<string, any>} T - The type of variables for the layout
 * @template [U=any] U - The return type of the page function (defaults to any)
 * @template [V=string] V - The return type of the layout function (defaults to string)
 * @typedef ResolvedLayout
 * @property {InternalLayoutFunction<T, U, V>} render - The layout function
 * @property {string} name - The name of the layout
 * @property {string | null} layoutStylePath - The string path to the layout style
 * @property {string | null} layoutClientPath - The string path to the layout client
 */

/**
 * Serializable subset of a Fastify request, safe to pass across the worker boundary.
 * Page functions receive this as their `request` param instead of the live FastifyRequest.
 *
 * @typedef {object} RequestData
 * @property {string} method - HTTP method (GET, POST, etc.)
 * @property {string} url - Full URL string
 * @property {Record<string, string>} params - Route params (e.g. { id: '123' })
 * @property {Record<string, string>} query - Parsed query string
 * @property {Record<string, string | string[]>} headers - Request headers
 */

/**
 * @typedef {{ pages: PageData<any, any, any>[], globalVars: object, errors: Error[] }} InitPagesResult
 */

/**
 * Initialize all PageData objects from siteData.
 * Returns initialized PageData[] ready for per-request rendering.
 * Does NOT write any files — rendering happens at request time.
 *
 * @param {SiteData} siteData
 * @returns {Promise<InitPagesResult>}
 */
export async function initPages (siteData) {
  /** @type {Error[]} */
  const errors = []

  const [
    defaultVars,
    bareGlobalVars,
  ] = await Promise.all([
    resolveVars({
      varsPath: join(__dirname, '../defaults/default.vars.js'),
    }),
    resolveVars({
      varsPath: siteData?.globalVars?.filepath,
    }),
  ])

  /** @type {ResolvedLayout<object, any, string>[]} */
  const resolvedLayoutResults = await pMap(Object.values(siteData.layouts), async (layout) => {
    const render = await resolveLayout(layout.filepath)
    return {
      render,
      name: layout.layoutName,
      layoutStylePath: layout.layoutStyle ? `/${layout.layoutStyle.outputRelname}` : null,
      layoutClientPath: layout.layoutClient ? `/${layout.layoutClient.outputRelname}` : null,
    }
  }, { concurrency: MAX_CONCURRENCY })

  const resolvedLayouts = keyBy(resolvedLayoutResults, 'name')

  /** @type {object} */
  const globalVars = {
    ...defaultVars,
    ...(siteData.defaultStyle ? { defaultStyle: true } : {}),
    ...bareGlobalVars,
  }

  /** @type {BuilderOptions} */
  const builderOptions = {
    markdownItSettingsPath: siteData.markdownItSettings?.filepath || null
  }

  const pages = await pMap(siteData.pages, async (pageInfo) => {
    const pageData = new PageData({
      pageInfo,
      globalVars,
      globalStyle: siteData?.globalStyle?.outputRelname,
      globalClient: siteData?.globalClient?.outputRelname,
      defaultStyle: siteData?.defaultStyle,
      defaultClient: siteData?.defaultClient,
      builderOptions,
    })
    try {
      await pageData.init({ layouts: resolvedLayouts })
    } catch (err) {
      if (!(err instanceof Error)) throw new Error('Non-error thrown while resolving vars', { cause: err })
      const variableResolveError = new Error(`Error resolving page vars for ${pageInfo.pageFile.filepath}`, { cause: err })
      errors.push(variableResolveError)
    }
    return pageData
  }, { concurrency: MAX_CONCURRENCY })

  if (errors.length > 0) return { pages: [], globalVars: {}, errors }

  // Run global.data.js after all pages are initialized
  const globalDataVars = await resolveGlobalData({
    globalDataPath: siteData.globalData?.filepath,
    pages,
  })

  if (Object.keys(globalDataVars).length > 0) {
    for (const page of pages) {
      page.globalDataVars = globalDataVars
    }
  }

  return { pages, globalVars, errors }
}

/**
 * Determine whether a page should be statically pre-rendered at startup.
 *
 * - `page.route.js` (type === 'route') files are always dynamic — they become Fastify
 *   GET routes rendered per-request with full request/reply context.
 * - `page.js` (type === 'js') files are always static — pre-rendered at startup.
 * - Directory-index MD and HTML pages (outputName === 'index.html') are always static —
 *   they can't access request context, and their clean URL is handled by @fastify/static
 *   or a web server serving index.html for directory requests.
 * - Loose markdown pages (outputName !== 'index.html', e.g. 'notes.html') keep their
 *   Fastify route so they can be served at a clean URL without the .html extension.
 *
 * @param {PageData<any, any, any>} pageData
 * @returns {boolean}
 */
export function isStaticPage (pageData) {
  const { pageInfo } = pageData
  if (pageInfo.type === 'route') return false
  if (pageInfo.type === 'js') return true
  if ((pageInfo.type === 'md' || pageInfo.type === 'html') && pageInfo.outputName === 'index.html') return true
  return false
}

/**
 * Pre-render all static pages and write them to dest/.
 * Static pages are `page.js` (type === 'js') and directory-index MD/HTML pages.
 * These are served directly as static files and don't need a Fastify route.
 *
 * @param {string} dest
 * @param {PageData<any, any, any>[]} pages
 * @returns {Promise<{ staticFilepaths: Set<string>, errors: Error[] }>}
 */
export async function buildStaticPages (dest, pages) {
  /** @type {Error[]} */
  const errors = []
  /** @type {Set<string>} */
  const staticFilepaths = new Set()

  await pMap(pages, async (pageData) => {
    if (!isStaticPage(pageData)) return

    staticFilepaths.add(pageData.pageInfo.pageFile.filepath)

    try {
      const html = await pageData.renderFullPage({ pages, request: undefined, reply: undefined })
      const outPath = join(dest, pageData.pageInfo.outputRelname)
      await mkdir(dirname(outPath), { recursive: true })
      await writeFile(outPath, html, 'utf-8')
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err))
      errors.push(new Error(`Error pre-rendering static page ${pageData.pageInfo.pageFile.relname}`, { cause: e }))
    }
  }, { concurrency: MAX_CONCURRENCY })

  return { staticFilepaths, errors }
}

/**
 * Run all templates from siteData, writing output files to dest.
 * Templates use a plain import() — no worker thread needed since they run once
 * at startup (and again on watch rebuilds), not per-request.
 *
 * @param {string} dest
 * @param {SiteData} siteData
 * @param {object} globalVars
 * @param {PageData<any, any, any>[]} pages
 * @returns {Promise<Error[]>}
 */
export async function buildTemplates (dest, siteData, globalVars, pages) {
  /** @type {Error[]} */
  const errors = []

  await pMap(siteData.templates, async (template) => {
    try {
      await templateBuilder({ dest, globalVars, template, pages })
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err))
      errors.push(new Error(`Error building template ${template.templateFile.relname}`, { cause: e }))
    }
  }, { concurrency: MAX_CONCURRENCY })

  return errors
}
