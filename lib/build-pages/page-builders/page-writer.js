/**
 * @import { FastifyRequest, FastifyReply } from 'fastify'
 * @import { PageInfo } from '../../identify-pages.js'
 * @import { PageData } from '../page-data.js'
 */

/**
 * @typedef {Object} BuilderOptions
 * @property {string | null | undefined} [markdownItSettingsPath] - Path to the markdown-it settings file
 */

/**
 * @template {Record<string, any>} T
 * @template [U=any] U - The return type of the page function (defaults to any)
 * @template [V=string] V - The return type of the layout function (defaults to string)
 * @typedef {PageData<T, U, V>} PageData
 */

/**
 * Common parameters for page functions.
 * Extends the standard domstack params with optional request/reply for dynamic pages.
 *
 * @template {Record<string, any>} T - The type of variables passed to the page function
 * @template [U=any] U - The return type of the page function (defaults to any)
 * @typedef {object} PageFunctionParams
 * @property {T} vars - All default, global, layout, page, and builder vars shallow merged.
 * @property {string[]} [scripts] - Array of script URLs to include.
 * @property {string[]} [styles] - Array of stylesheet URLs to include.
 * @property {PageInfo} page - Info about the current page
 * @property {PageData<T, U, string>[]} pages - An array of info about every page
 * @property {Object<string, string>} [workers] - Map of worker names to their output paths
 * @property {FastifyRequest} [request] - Fastify request (only in dynamic/server context)
 * @property {FastifyReply} [reply] - Fastify reply (only in dynamic/server context)
 * @property {Record<string, any>} [state] - Per-render application state.
 * @property {any} [data] - Data returned by a page load function.
 */

/**
 * Synchronous page function for rendering a page layout.
 *
 * @template {Record<string, any>} T - The type of variables passed to the page function
 * @template [U=any] U - The return type of the page function (defaults to any)
 * @callback PageFunction
 * @param {PageFunctionParams<T, U>} params - The parameters for the pageLayout.
 * @returns {U | Promise<U>} The rendered inner page thats compatible with its matched layout
 */

/**
 * Asynchronous page function for rendering a page layout.
 *
 * @template {Record<string, any>} T - The type of variables passed to the page function
 * @template [U=any] U - The return type of the page function (defaults to any)
 * @callback AsyncPageFunction
 * @param {PageFunctionParams<T, U>} params - The parameters for the pageLayout.
 * @returns {Promise<U>} The rendered inner page thats compatible with its matched layout
 */

/**
 * pageLayout functions can be used to type a name.layout.js file (can be sync or async).
 *
 * @template {Record<string, any>} T - The type of variables passed to the page function
 * @template [U=any] U - The return type of the page function (defaults to any)
 * @typedef {PageFunction<T, U> | AsyncPageFunction<T, U>} InternalPageFunction
 */

/**
 * @template {Record<string, any>} T - The type of variables passed to the load function
 * @template [U=any] U - The return type of the page function (defaults to any)
 * @callback PageLoadFunction
 * @param {PageFunctionParams<T, U>} params - The parameters for loading page data.
 * @returns {any}
 */

/**
 * @template {Record<string, any>} T - The type of variables passed to the partial function
 * @template [U=any] U - The return type of the page function (defaults to any)
 * @callback PagePartialFunction
 * @param {PageFunctionParams<T, U>} params - The parameters for rendering the partial.
 * @returns {U | Promise<U>}
 */

/**
 * @template {Record<string, any>} T - The type of variables for the page
 * @template [U=any] U - The return type of the pageLayout function
 * @typedef PageBuilderResult
 * @property {object} vars - Any variables resolved by the builder
 * @property {InternalPageFunction<T, U>} pageLayout - The function that returns the rendered page
 * @property {PageLoadFunction<T, U>} [load] - Optional page data loader.
 * @property {Record<string, PagePartialFunction<T, U>>} [partials] - Optional named page partials.
 */

/**
 * @template {Record<string, any>} T - The type of variables for the page
 * @template [U=any] U - The return type of the pageLayout function
 * @callback PageBuilderType
 *
 * @param {object} params
 * @param {PageInfo} params.pageInfo
 * @param {BuilderOptions} [params.options]
 * @returns {Promise<PageBuilderResult<T, U>>} - The results of the build step.
 */
