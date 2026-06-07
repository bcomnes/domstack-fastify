/**
 * @import { PageInfo } from '../identify-pages.js'
 * @import { BuilderOptions } from './page-builders/page-writer.js'
 * @import { ResolvedLayout } from './index.js'
 * @import { FastifyRequest, FastifyReply } from 'fastify'
 */

import { resolveVars, resolvePostVars } from './resolve-vars.js'
import { pageBuilders } from './page-builders/index.js'
import { render as renderHtml } from 'fragtml'
// @ts-expect-error
import pretty from 'pretty'

/**
 * @typedef {Object<string, string>} WorkerFiles
 */

/**
 * Resolves a layout from an ESM module.
 *
 * @function
 * @template {Record<string, any>} T - The type of variables for the layout
 * @template [U=any] U - The return type of the page function (defaults to any)
 * @template [V=string] V - The return type of the layout function (defaults to string)
 * @param {string} layoutPath - The string path to the layout ESM module.
 * @returns {Promise<InternalLayoutFunction<T, U, V>>} The resolved layout exported as default from the module.
 */
export async function resolveLayout (layoutPath) {
  const { default: layout } = await import(layoutPath)
  return layout
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function toHtmlString (value) {
  if (typeof value === 'string') return value
  return renderHtml(value)
}

/**
  * Common parameters for layout functions.
  *
  * @template {Record<string, any>} T - The type of variables passed to the layout function
  * @template [U=any] U - The return type of the page function (defaults to any)
  * @template [V=string] V - The return type of the layout function (defaults to string)
  * @typedef {object} LayoutFunctionParams
  * @property {T} vars - All default, global, layout, page, and builder vars shallow merged.
  * @property {string[]} [scripts] - Array of script URLs to include.
  * @property {string[]} [styles] - Array of stylesheet URLs to include.
  * @property {U} children - The children content, either as a string or a render function.
  * @property {PageInfo} page - Info about the current page
  * @property {PageData<T, U, V>[]} pages - An array of info about every page
 * @property {Object<string, string>} [workers] - Map of worker names to their output paths
 * @property {FastifyRequest} [request] - The live Fastify request object for dynamic rendering.
 * @property {FastifyReply} [reply] - The live Fastify reply object for dynamic rendering.
 * @property {Record<string, any>} [state] - Per-render application state.
 * @property {any} [data] - Data returned from a page `load()` function.
  */

/**
  * Synchronous callback for rendering a layout.
  *
  * @template {Record<string, any>} T - The type of variables passed to the layout function
  * @template [U=any] U - The return type of the page function (defaults to any)
  * @template [V=string] V - The return type of the layout function (defaults to string)
  * @callback LayoutFunction
  * @param {LayoutFunctionParams<T, U, V>} params - The parameters for the layout.
  * @returns {V | Promise<V>} The rendered content.
  */

/**
  * Asynchronous callback for rendering a layout.
  *
  * @template {Record<string, any>} T - The type of variables passed to the layout function
  * @template [U=any] U - The return type of the page function (defaults to any)
  * @template [V=string] V - The return type of the layout function (defaults to string)
  * @callback AsyncLayoutFunction
  * @param {LayoutFunctionParams<T, U, V>} params - The parameters for the layout.
  * @returns {Promise<V>} The rendered content.
  */

/**
  * Callback for rendering a layout (can be sync or async).
  *
  * @template {Record<string, any>} T - The type of variables passed to the layout function
  * @template [U=any] U - The return type of the page function (defaults to any)
  * @template [V=string] V - The return type of the layout function (defaults to string)
  * @typedef {LayoutFunction<T, U, V> | AsyncLayoutFunction<T, U, V>} InternalLayoutFunction
  */

/**
 * Represents the data for a page.
 * @template {Record<string, any>} T - The type of variables for the page data
 * @template [U=any] U - The return type of the page function (defaults to any)
 * @template [V=string] V - The return type of the layout function (defaults to string)
 */
export class PageData {
  /** @type {PageInfo} */ pageInfo
  /** @type {ResolvedLayout<T, U, V> | null | undefined} */ layout
  /** @type {object} */ globalVars
  /** @type {object} */ globalDataVars = {}
  /** @type {object?} */ pageVars = null
  /** @type {object?} */ builderVars = null
  /** @type {string[]} */ styles = []
  /** @type {string[]} */ scripts = []
  /** @type {WorkerFiles} */ workerFiles = {}
  /** @type {boolean} */ #initialized = false
  /** @type {string?} */ #defaultStyle = null
  /** @type {string?} */ #defaultClient = null
  /** @type {BuilderOptions} */ builderOptions

  /**
   * Creates an instance of PageData.
   *
   * @param {object} options - The options object.
   * @param  {PageInfo} options.pageInfo - Page-specific data.
   * @param  {object} options.globalVars - Global variables available to all pages.
   * @param  {string | undefined} options.globalStyle - Global style path.
   * @param  {string | undefined} options.globalClient - Global client-side script path.
   * @param  {string?} options.defaultStyle - Default style path.
   * @param  {string?} options.defaultClient - Default client-side script path.
   * @param  {BuilderOptions} options.builderOptions - Options for page builders.
   */
  constructor ({
    pageInfo,
    globalVars,
    globalStyle,
    globalClient,
    defaultStyle,
    defaultClient,
    builderOptions,
  }) {
    this.pageInfo = pageInfo
    this.globalVars = globalVars
    this.#defaultStyle = defaultStyle
    this.#defaultClient = defaultClient
    this.builderOptions = builderOptions

    if (globalStyle) {
      this.styles.push(`/${globalStyle}`)
    }
    if (globalClient) {
      this.scripts.push(`/${globalClient}`)
    }
  }

  /**
   * Returns the fully resolved variable set for the page. Requires initialization.
   * @return {T} globalVars, pageVars, and buildVars merged together
   */
  get vars () {
    if (!this.#initialized) throw new Error('Initialize PageData before accessing vars')
    const { globalVars, globalDataVars, pageVars, builderVars } = this
    // @ts-ignore
    return {
      ...globalVars,
      ...globalDataVars,
      ...pageVars,
      ...builderVars,
    }
  }

  /**
   * Access web worker file paths associated with this page
   * @return {WorkerFiles} Map of worker names to their output paths
   */
  get workers () {
    return this.workerFiles
  }

  /**
   * @param  {object} params - Parameters required to initialize
   * @param  {Record<string,ResolvedLayout<T, U, V>>} params.layouts - The array of ResolvedLayouts
   */
  async init ({ layouts }) {
    if (this.#initialized) return
    const { pageInfo, globalVars } = this
    if (!pageInfo) throw new Error('A page is required to initialize')
    const { pageVars, type } = pageInfo
    this.pageVars = await resolveVars({
      varsPath: pageVars?.filepath,
      resolveVars: globalVars,
    })
    await resolvePostVars({ varsPath: pageVars?.filepath })

    const builder = pageBuilders[type]
    const { vars: builderVars } = await builder({ pageInfo, options: this.builderOptions })
    this.builderVars = builderVars

    /** @type {object} */
    const finalVars = {
      ...globalVars,
      ...this.pageVars,
      ...builderVars,
    }

    if (!('layout' in finalVars)) throw new Error('Page variables missing a layout var')
    if (typeof finalVars.layout !== 'string') throw new Error('Layout variable must be a string')

    this.layout = layouts[finalVars.layout]
    if (!this.layout) throw new Error('Unable to resolve a layout')

    if (this.layout.layoutStylePath) {
      this.styles.push(this.layout.layoutStylePath)
    }

    if (this.layout.layoutClientPath) {
      this.scripts.push(this.layout.layoutClientPath)
    }

    if (pageInfo.pageStyle) {
      this.styles.push(`./${pageInfo.pageStyle.outputName}`)
    }
    if (pageInfo.clientBundle) {
      this.scripts.push(`./${pageInfo.clientBundle.outputName}`)
    }

    if (pageInfo.workers) {
      for (const [workerName, workerFile] of Object.entries(pageInfo.workers)) {
        if (workerFile.outputRelname) {
          this.workerFiles[workerName] = `./${workerFile.outputName}`
        }
      }
    }

    if ('defaultStyle' in finalVars && finalVars.defaultStyle) {
      if (this.#defaultClient) this.scripts.unshift(`/${this.#defaultClient}`)
      if (this.#defaultStyle) this.styles.unshift(`/${this.#defaultStyle}`)
    }

    this.#initialized = true
  }

  /**
   * Render the inner contents of a page.
   * @param  {object} params The params required to render the page
   * @param  {PageData<T, U, V>[]} params.pages An array of initialized PageDatas.
   * @param  {FastifyRequest} [params.request] The fastify request object (optional, for dynamic pages)
   * @param  {FastifyReply} [params.reply] The fastify reply object (optional, for dynamic pages)
   * @param  {Record<string, any>} [params.state] Per-render application state.
   * @param  {any} [params.data] Preloaded page data. If omitted, a page `load()` export is invoked when present.
   */
  async renderInnerPage ({ pages, request, reply, state = {}, data }) {
    if (!this.#initialized) throw new Error('Must be initialized before rendering inner pages')
    const { pageInfo, styles, scripts, vars, builderOptions, workers } = this
    if (!pageInfo) throw new Error('A page is required to render')
    const builder = pageBuilders[pageInfo.type]
    const { pageLayout, load } = await builder({ pageInfo, options: builderOptions })
    const renderContext = { vars, styles, scripts, pages: /** @type {any} */ (pages), page: pageInfo, workers, request, reply, state }
    const resolvedData = data ?? (typeof load === 'function'
      ? await /** @type {any} */ (load)(renderContext)
      : undefined)
    // @ts-expect-error - Builder types vary by page type, but the runtime type is correct
    const results = await pageLayout({ ...renderContext, data: resolvedData })
    return results
  }

  /**
   * Render a named partial exported by a page module.
   * @param  {object} params The params required to render the partial
   * @param  {string} params.name The partial name.
   * @param  {PageData<T, U, V>[]} params.pages An array of initialized PageDatas.
   * @param  {FastifyRequest} [params.request] The fastify request object (optional, for dynamic pages)
   * @param  {FastifyReply} [params.reply] The fastify reply object (optional, for dynamic pages)
   * @param  {Record<string, any>} [params.state] Per-render application state.
   * @param  {any} [params.data] Preloaded page data. If omitted, a page `load()` export is invoked when present.
   */
  async renderPartial ({ name, pages, request, reply, state = {}, data }) {
    if (!this.#initialized) throw new Error('Must be initialized before rendering partials')
    const { pageInfo, styles, scripts, vars, builderOptions, workers } = this
    if (!pageInfo) throw new Error('A page is required to render')
    const builder = pageBuilders[pageInfo.type]
    const { load, partials } = await builder({ pageInfo, options: builderOptions })
    if (!partials || typeof partials !== 'object') {
      throw new Error(`Page ${pageInfo.pageFile.relname} does not export partials`)
    }
    const partial = partials[name]
    if (typeof partial !== 'function') {
      throw new Error(`Page ${pageInfo.pageFile.relname} does not export partial "${name}"`)
    }
    const renderContext = { vars, styles, scripts, pages: /** @type {any} */ (pages), page: pageInfo, workers, request, reply, state }
    const resolvedData = data ?? (typeof load === 'function'
      ? await /** @type {any} */ (load)(renderContext)
      : undefined)
    return /** @type {any} */ (partial)({ ...renderContext, data: resolvedData })
  }

  /**
   * Render the full contents of a page with its layout
   * @param  {object} params The params required to render the page
   * @param  {PageData<T, U, V>[]} params.pages An array of initialized PageDatas.
   * @param  {FastifyRequest} [params.request] The fastify request object (optional, for dynamic pages)
   * @param  {FastifyReply} [params.reply] The fastify reply object (optional, for dynamic pages)
   * @param  {Record<string, any>} [params.state] Per-render application state.
   * @param  {any} [params.data] Preloaded page data. If omitted, a page `load()` export is invoked when present.
   */
  async renderFullPage ({ pages, request, reply, state = {}, data }) {
    if (!this.#initialized) throw new Error('Must be initialized before rendering full pages')
    const { pageInfo, layout, vars, styles, scripts, builderOptions, workers } = this
    if (!pageInfo) throw new Error('A page is required to render')
    if (!layout) throw new Error('A layout is required to render')
    const builder = pageBuilders[pageInfo.type]
    const { pageLayout, load } = await builder({ pageInfo, options: builderOptions })
    const renderContext = { vars, styles, scripts, pages: /** @type {any} */ (pages), page: pageInfo, workers, request, reply, state }
    const resolvedData = data ?? (typeof load === 'function'
      ? await /** @type {any} */ (load)(renderContext)
      : undefined)

    if (reply?.sent) return ''

    // @ts-expect-error - Builder types vary by page type, but the runtime type is correct
    const innerPage = await pageLayout({ ...renderContext, data: resolvedData })

    if (reply?.sent) return ''

    /** @type {any} */
    const layoutContext = {
      vars,
      styles,
      scripts,
      page: pageInfo,
      pages: /** @type {any} */ (pages),
      // @ts-ignore - innerPage type varies by page builder but layout handles it
      children: innerPage,
      workers: this.workers,
      state,
      data: resolvedData,
    }
    if (request) layoutContext.request = request
    if (reply) layoutContext.reply = reply

    return pretty(toHtmlString(
      await layout.render(layoutContext)
    ))
  }
}
