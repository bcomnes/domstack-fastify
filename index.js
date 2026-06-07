/**
 * @domstack/fastify
 *
 * Fastify plugin for the domstack page/layout/variable-cascade system.
 * Dynamic pages, loaders, actions, and render helpers run in the Fastify
 * process so they can use live request/reply objects and app decorators.
 */

/**
 * @import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
 * @import { BuildContext } from 'esbuild'
 * @import { FromSchema, JSONSchema } from 'json-schema-to-ts'
 * @import { PageData } from './lib/build-pages/page-data.js'
 * @import { PageInfo, SiteData } from './lib/identify-pages.js'
 * @import { RouteHookInfo, RouteInfo as IdentifiedRouteInfo } from './lib/identify-routes.js'
 * @import { HtmlResult } from 'fragtml/types.js'
 */

import { dirname, resolve } from 'node:path'
import { mkdir, readdir } from 'node:fs/promises'
import { once } from 'node:events'
import fp from 'fastify-plugin'
import chokidar from 'chokidar'
import { isHtmlResult, render as renderHtml } from 'fragtml'
import {
  identifyPages,
  jsRoutePageNames,
  jsGetRoutePageNames,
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
import {
  defaultAutoHooksPattern,
  getRouteHooksForPath,
  identifyRoutes,
  prefixUrl,
  routePathToUrl,
} from './lib/identify-routes.js'
import { buildEsbuild, buildEsbuildWatch } from './lib/build-esbuild/index.js'
import { buildStatic } from './lib/build-static/index.js'
import { initPages, buildTemplates, buildStaticPages } from './lib/build-pages/index.js'

const responseResultSymbol = Symbol.for('@domstack/fastify.responseResult')

/**
 * @typedef {IdentifiedRouteInfo} RouteInfo
 * @typedef {IdentifiedRouteInfo['method']} RouteMethod
 */

/**
 * @typedef {object} DomstackFastifyOptions
 * @property {string} src - Path to the domstack source directory.
 * @property {string} dest - Path to the output directory for client bundles and static assets.
 * @property {string} [prefix] - URL prefix for public page metadata. Fastify also treats this as a normal plugin prefix.
 * @property {string[]} [ignore] - Patterns to ignore during discovery.
 * @property {boolean} [buildDrafts] - Whether to include draft pages.
 * @property {string[]} [target] - esbuild target environments.
 * @property {boolean} [watch] - Enable asset/static rebuild watching. Route module hot reload is caller-owned through process restart.
 * @property {boolean | 'if-missing'} [build] - Build outputs at startup. Defaults to true.
 * @property {boolean} [routeParams] - Convert `_id` and `__country-__language` directory segments to params. Defaults to true.
 * @property {boolean | ((folderParent: string, folderName: string) => string | false)} [dirNameRoutePrefix] - Autoload-compatible directory prefix handling. Defaults to true.
 * @property {boolean} [autoHooks] - Enable domstack scoped autohook files.
 * @property {boolean} [cascadeHooks] - Cascade parent autohooks into child route paths.
 * @property {boolean} [overwriteHooks] - Reset the cascade when a nested autohook is found.
 * @property {RegExp} [autoHooksPattern] - Autoload-compatible hook filename matcher.
 */

/**
 * @typedef {DomstackFastifyOptions} BuildDomstackFastifyOptions
 */

/**
 * @typedef {object} RenderPageOptions
 * @property {string | PageInfo | PageData<any, any, any>} [page]
 * @property {number} [statusCode]
 * @property {Record<string, string | number | string[]>} [headers]
 * @property {Record<string, any>} [state]
 * @property {any} [data]
 */

/**
 * @typedef {RenderPageOptions} RenderInnerOptions
 */

/**
 * @typedef {RenderPageOptions} RenderPartialOptions
 */

/**
 * @callback PagePartialFunction
 * @param {RoutePageContext & { data?: any, state: Record<string, any> }} ctx
 * @returns {string | HtmlResult | Promise<string | HtmlResult>}
 */

/**
 * @typedef {Record<string, PagePartialFunction>} PagePartials
 */

/**
 * @typedef {object} ResponseResult
 * @property {'html' | 'json' | 'redirect' | 'noContent'} kind
 * @property {any} [body]
 * @property {string} [location]
 * @property {number} [statusCode]
 * @property {Record<string, string | number | string[]>} [headers]
 */

/**
 * @typedef FormFieldError
 * @property {string} field
 * @property {string} message
 * @property {string | undefined} [keyword]
 * @property {Record<string, any> | undefined} [params]
 */

/**
 * @typedef FormErrors
 * @property {Record<string, FormFieldError[]>} fields
 * @property {FormFieldError[]} form
 */

/**
 * @template [TParams=unknown], [TQuery=unknown], [TBody=unknown], [THeaders=unknown]
 * @typedef RouteContext
 * @property {FastifyRequest} request
 * @property {FastifyReply} reply
 * @property {FastifyInstance} server
 * @property {TParams} params
 * @property {TQuery} query
 * @property {TBody} body
 * @property {THeaders} headers
 * @property {Record<string, any>} vars
 * @property {PageInfo | null} page
 * @property {PageData<any, any, any>[]} pages
 * @property {RouteInfo} route
 * @property {(options?: RenderPageOptions) => Promise<ResponseResult>} renderPage
 * @property {(options?: RenderInnerOptions) => Promise<ResponseResult>} renderInner
 * @property {(name: string, options?: RenderPartialOptions) => Promise<ResponseResult>} renderPartial
 * @property {(location: string, options?: { statusCode?: number, headers?: Record<string, string | number | string[]> }) => ResponseResult} redirect
 * @property {(location: string, options?: { headers?: Record<string, string | number | string[]> }) => ResponseResult} seeOther
 * @property {(options?: { statusCode?: number, headers?: Record<string, string | number | string[]> }) => ResponseResult} noContent
 * @property {(body: string | HtmlResult, options?: { statusCode?: number, headers?: Record<string, string | number | string[]> }) => ResponseResult} html
 * @property {(body: any, options?: { statusCode?: number, headers?: Record<string, string | number | string[]> }) => ResponseResult} json
 * @property {typeof formErrors} formErrors
 * @property {typeof fieldError} fieldError
 * @property {typeof stringField} stringField
 * @property {typeof booleanField} booleanField
 * @property {typeof arrayField} arrayField
 */

/**
 * @template TSchema
 * @typedef {RouteContext<
 *   TSchema extends { params: infer TParams extends JSONSchema } ? FromSchema<TParams> : unknown,
 *   TSchema extends { querystring: infer TQuery extends JSONSchema } ? FromSchema<TQuery> : unknown,
 *   TSchema extends { body: infer TBody extends JSONSchema } ? FromSchema<TBody> : unknown,
 *   TSchema extends { headers: infer THeaders extends JSONSchema } ? FromSchema<THeaders> : unknown
 * >} RouteContextForSchema
 */

/**
 * @typedef RoutePageContext
 * @property {Record<string, any>} vars
 * @property {string[]} styles
 * @property {string[]} scripts
 * @property {PageData<any, any, any>[]} pages
 * @property {PageInfo} page
 * @property {Record<string, string>} workers
 * @property {FastifyRequest} [request]
 * @property {FastifyReply} [reply]
 * @property {Record<string, any>} [state]
 * @property {any} [data]
 */

/**
 * @callback RoutePageFunction
 * @param {RoutePageContext} ctx
 * @returns {string | HtmlResult | Promise<string | HtmlResult>}
 */

/**
 * @callback MethodRouteFunction
 * @param {RouteContext} ctx
 * @returns {any}
 */

/**
 * @template TSchema
 * @callback MethodRouteFunctionForSchema
 * @param {RouteContextForSchema<TSchema>} ctx
 * @returns {any}
 */

/**
 * @callback RouteOptionsHook
 * @param {Record<string, any>} options
 * @returns {Record<string, any> | Promise<Record<string, any>>}
 */

/**
 * @callback ValidationErrorHandler
 * @param {RouteContext} ctx
 * @param {Error & { validation?: any[] }} error
 * @returns {any}
 */

/**
 * @typedef {RoutePageContext} LoadContext
 */

/**
 * @callback LoadFunction
 * @param {LoadContext} ctx
 * @returns {any}
 */

/**
 * @param {SiteData} siteData
 * @returns {boolean}
 */
function hasClientBundles (siteData) {
  return siteData.pages.some(p => p.clientBundle || p.pageStyle) ||
    Boolean(siteData.globalClient) ||
    Boolean(siteData.globalStyle) ||
    Object.values(siteData.layouts).some(l => l.layoutClient || l.layoutStyle)
}

/**
 * @param {string} dest
 * @param {boolean | 'if-missing'} buildMode
 * @returns {Promise<boolean>}
 */
async function shouldBuild (dest, buildMode) {
  if (buildMode === true) return true
  if (buildMode === false) return false
  try {
    const entries = await readdir(dest)
    return entries.length === 0
  } catch {
    return true
  }
}

/**
 * @param {SiteData} siteData
 * @param {string} src
 * @param {DomstackFastifyOptions} opts
 */
function applyPageUrls (siteData, src, opts) {
  for (const page of siteData.pages) {
    page.url = prefixUrl(opts.prefix, routePathToUrl(src, page.path, {
      outputName: page.outputName,
      routeParams: opts.routeParams ?? true,
      dirNameRoutePrefix: opts.dirNameRoutePrefix ?? true,
    }))
  }
}

/**
 * @param {string} src
 * @param {DomstackFastifyOptions} opts
 * @returns {Promise<SiteData>}
 */
async function discoverPages (src, opts) {
  const siteData = await identifyPages(src, {
    ignore: opts.ignore,
    buildDrafts: opts.buildDrafts ?? false,
  })
  applyPageUrls(siteData, src, opts)
  return siteData
}

/**
 * @param {Error[]} errors
 * @param {string} message
 */
function throwIfErrors (errors, message) {
  if (errors.length === 0) return
  throw new AggregateError(errors, message)
}

/**
 * @param {any} value
 * @returns {value is ResponseResult}
 */
function isResponseResult (value) {
  return Boolean(value && typeof value === 'object' && /** @type {any} */ (value)[responseResultSymbol] === true)
}

/**
 * @param {ResponseResult['kind']} kind
 * @param {Record<string, any>} options
 * @returns {ResponseResult}
 */
function responseResult (kind, options = {}) {
  /** @type {Record<string | symbol, any>} */
  const result = { kind }
  result[responseResultSymbol] = true
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) result[key] = value
  }
  return /** @type {ResponseResult} */ (result)
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function toHtmlString (value) {
  if (typeof value === 'string') return value
  if (isHtmlResult(value)) return renderHtml(value)
  return String(value)
}

/**
 * @param {FastifyReply} reply
 * @param {Record<string, string | number | string[]> | undefined} headers
 */
function applyHeaders (reply, headers) {
  if (!headers) return
  for (const [name, value] of Object.entries(headers)) {
    reply.header(name, value)
  }
}

/**
 * @param {FastifyReply} reply
 * @param {ResponseResult} result
 */
function sendResponseResult (reply, result) {
  applyHeaders(reply, result.headers)

  switch (result.kind) {
    case 'redirect': {
      reply
        .code(result.statusCode ?? 302)
        .header('location', result.location ?? '/')
        .send()
      return
    }
    case 'noContent': {
      reply
        .code(result.statusCode ?? 204)
        .send()
      return
    }
    case 'json': {
      if (result.statusCode) reply.code(result.statusCode)
      reply.send(result.body)
      return
    }
    case 'html': {
      if (result.statusCode) reply.code(result.statusCode)
      reply
        .type('text/html')
        .send(toHtmlString(result.body ?? ''))
    }
  }
}

/**
 * @param {FastifyReply} reply
 * @param {any} result
 */
function sendRouteResult (reply, result) {
  if (reply.sent) return
  if (result === undefined) return
  if (isResponseResult(result)) {
    sendResponseResult(reply, result)
    return
  }
  if (typeof result === 'string' || isHtmlResult(result)) {
    reply.type('text/html').send(toHtmlString(result))
    return
  }
  reply.send(result)
}

/**
 * @param {unknown} error
 * @returns {FormErrors}
 */
export function formErrors (error) {
  /** @type {FormErrors} */
  const normalized = { fields: {}, form: [] }
  const validation = error && typeof error === 'object' && 'validation' in error && Array.isArray(error.validation)
    ? error.validation
    : []

  for (const item of validation) {
    const params = item && typeof item === 'object' && item.params && typeof item.params === 'object'
      ? item.params
      : undefined
    const missingProperty = params && 'missingProperty' in params ? String(params.missingProperty) : ''
    const instancePath = item && typeof item === 'object' && typeof item.instancePath === 'string' ? item.instancePath : ''
    const field = missingProperty || instancePath.split('/').filter(Boolean).at(-1) || ''
    const fieldError = {
      field,
      message: item && typeof item === 'object' && typeof item.message === 'string' ? item.message : 'Invalid value',
      keyword: item && typeof item === 'object' && typeof item.keyword === 'string' ? item.keyword : undefined,
      params,
    }

    if (!field) {
      normalized.form.push(fieldError)
      continue
    }
    normalized.fields[field] ??= []
    normalized.fields[field].push(fieldError)
  }

  return normalized
}

/**
 * @param {FormErrors | Record<string, any>} errors
 * @param {string} fieldName
 * @returns {FormFieldError | null}
 */
export function fieldError (errors, fieldName) {
  if ('fields' in errors && errors.fields && Array.isArray(errors.fields[fieldName])) {
    return errors.fields[fieldName][0] ?? null
  }
  const value = /** @type {Record<string, any>} */ (errors)[fieldName]
  if (!value) return null
  if (typeof value === 'string') return { field: fieldName, message: value }
  if (Array.isArray(value)) return value[0] ?? null
  return value
}

/**
 * @param {Record<string, any> | null | undefined} body
 * @param {string} name
 * @returns {string}
 */
export function stringField (body, name) {
  const value = body?.[name]
  if (value === undefined || value === null) return ''
  if (Array.isArray(value)) return value[0] === undefined || value[0] === null ? '' : String(value[0])
  return String(value)
}

/**
 * @param {Record<string, any> | null | undefined} body
 * @param {string} name
 * @returns {boolean}
 */
export function booleanField (body, name) {
  const value = body?.[name]
  if (Array.isArray(value)) return value.some(item => booleanField({ value: item }, 'value'))
  return value === true || value === 'true' || value === 'on' || value === '1' || value === 1
}

/**
 * @param {Record<string, any> | null | undefined} body
 * @param {string} name
 * @returns {string[]}
 */
export function arrayField (body, name) {
  const value = body?.[name]
  if (value === undefined || value === null) return []
  if (Array.isArray(value)) return value.map(item => String(item))
  return [String(value)]
}

/**
 * @param {PageData<any, any, any>[]} pages
 * @param {string} filepath
 * @returns {PageData<any, any, any> | null}
 */
function pageDataByFilepath (pages, filepath) {
  return pages.find(page => page.pageInfo.pageFile.filepath === filepath) ?? null
}

/**
 * @param {PageData<any, any, any>[]} pages
 * @param {string} routePath
 * @returns {PageData<any, any, any> | null}
 */
function pageDataByRoutePath (pages, routePath) {
  return pages.find(page => page.pageInfo.path === routePath && page.pageInfo.outputName === 'index.html') ?? null
}

/**
 * @param {object} params
 * @param {PageData<any, any, any>[]} params.pages
 * @param {string} params.src
 * @param {string} params.baseFilepath
 * @param {string | PageInfo | PageData<any, any, any> | undefined} params.target
 * @param {PageData<any, any, any> | null} params.currentPageData
 * @returns {PageData<any, any, any>}
 */
function resolveRenderTargetPage ({ pages, src, baseFilepath, target, currentPageData }) {
  if (!target) {
    if (currentPageData) return currentPageData
    throw new Error('No current page is available. Pass a page option.')
  }

  if (typeof target === 'object' && 'pageInfo' in target) {
    return /** @type {PageData<any, any, any>} */ (target)
  }

  if (typeof target === 'object' && 'pageFile' in target) {
    const pageData = pageDataByFilepath(pages, target.pageFile.filepath)
    if (pageData) return pageData
    throw new Error(`Unable to find page ${target.pageFile.relname}`)
  }

  const targetPath = String(target)
  const filepath = targetPath.startsWith('.')
    ? resolve(dirname(baseFilepath), targetPath)
    : resolve(src, targetPath)

  const pageData = pages.find(page =>
    page.pageInfo.pageFile.filepath === filepath ||
    page.pageInfo.pageFile.relname === targetPath
  )
  if (!pageData) throw new Error(`Unable to find page ${targetPath}`)
  return pageData
}

/**
 * @param {object} params
 * @param {FastifyRequest} params.request
 * @param {FastifyReply} params.reply
 * @param {PageData<any, any, any>[]} params.pages
 * @param {PageData<any, any, any> | null} params.pageData
 * @param {RouteInfo} params.route
 * @param {string} params.src
 * @param {string} params.routeFilepath
 * @returns {RouteContext}
 */
function createRouteContext ({ request, reply, pages, pageData, route, src, routeFilepath }) {
  const currentPageData = pageData ?? pageDataByRoutePath(pages, route.path)
  const currentPage = currentPageData?.pageInfo ?? route.page ?? null

  return {
    request,
    reply,
    server: request.server,
    params: request.params ?? {},
    query: request.query ?? {},
    body: request.body,
    headers: request.headers,
    vars: currentPageData?.vars ?? {},
    page: currentPage,
    pages,
    route,
    renderPage: async (options = {}) => {
      const target = resolveRenderTargetPage({
        pages,
        src,
        baseFilepath: routeFilepath,
        target: options.page,
        currentPageData,
      })
      const body = await target.renderFullPage({
        pages,
        request,
        reply,
        state: options.state ?? {},
        data: options.data,
      })
      return responseResult('html', { body, statusCode: options.statusCode, headers: options.headers })
    },
    renderInner: async (options = {}) => {
      const target = resolveRenderTargetPage({
        pages,
        src,
        baseFilepath: routeFilepath,
        target: options.page,
        currentPageData,
      })
      const body = await target.renderInnerPage({
        pages,
        request,
        reply,
        state: options.state ?? {},
        data: options.data,
      })
      return responseResult('html', { body, statusCode: options.statusCode, headers: options.headers })
    },
    renderPartial: async (name, options = {}) => {
      const target = resolveRenderTargetPage({
        pages,
        src,
        baseFilepath: routeFilepath,
        target: options.page,
        currentPageData,
      })
      const body = await target.renderPartial({
        name,
        pages,
        request,
        reply,
        state: options.state ?? {},
        data: options.data,
      })
      return responseResult('html', { body, statusCode: options.statusCode, headers: options.headers })
    },
    redirect: (location, options = {}) => responseResult('redirect', {
      location,
      statusCode: options.statusCode ?? 302,
      headers: options.headers,
    }),
    seeOther: (location, options = {}) => responseResult('redirect', {
      location,
      statusCode: 303,
      headers: options.headers,
    }),
    noContent: (options = {}) => responseResult('noContent', {
      statusCode: options.statusCode ?? 204,
      headers: options.headers,
    }),
    html: (body, options = {}) => responseResult('html', {
      body,
      statusCode: options.statusCode,
      headers: options.headers,
    }),
    json: (body, options = {}) => responseResult('json', {
      body,
      statusCode: options.statusCode,
      headers: options.headers,
    }),
    formErrors,
    fieldError,
    stringField,
    booleanField,
    arrayField,
  }
}

/**
 * @param {FastifyInstance} app
 * @param {Function} plugin
 * @param {object} [opts]
 */
async function runPluginInScope (app, plugin, opts = {}) {
  if (plugin.length >= 3) {
    await new Promise((resolve, reject) => {
      plugin(app, opts, (/** @type {Error | null | undefined} */ err) => {
        if (err) reject(err)
        else resolve(undefined)
      })
    })
    return
  }
  await plugin(app, opts)
}

/**
 * @param {FastifyInstance} app
 * @param {RouteHookInfo[]} hooks
 */
async function applyRouteHooks (app, hooks) {
  for (const hook of hooks) {
    const hookModule = await import(hook.filepath)
    if (typeof hookModule.default !== 'function') {
      throw new Error(`Domstack autohook ${hook.relname} must export a default Fastify plugin function`)
    }
    await runPluginInScope(app, hookModule.default)
  }
}

/**
 * @param {FastifyInstance} fastify
 * @param {RouteInfo} route
 * @param {RouteHookInfo[]} routeHooks
 * @param {DomstackFastifyOptions} opts
 * @param {(app: FastifyInstance) => Promise<void>} registerRoute
 */
async function registerWithRouteHooks (fastify, route, routeHooks, opts, registerRoute) {
  const hooks = getRouteHooksForPath(routeHooks, route.path, {
    autoHooks: opts.autoHooks ?? false,
    cascadeHooks: opts.cascadeHooks ?? false,
    overwriteHooks: opts.overwriteHooks ?? false,
  })

  if (hooks.length === 0) {
    await registerRoute(fastify)
    return
  }

  await fastify.register(async function domstackHookScope (app) {
    await applyRouteHooks(app, hooks)
    await registerRoute(app)
  })
}

/**
 * @param {object} params
 * @param {RouteInfo} params.route
 * @param {any} params.routeModule
 * @param {(request: FastifyRequest, reply: FastifyReply) => Promise<void>} params.handler
 * @param {PageData<any, any, any>[]} params.pages
 * @param {string} params.src
 * @returns {Promise<Record<string, any>>}
 */
async function buildRouteOptions ({ route, routeModule, handler, pages, src }) {
  /** @type {Record<string, any>} */
  const baseOptions = {
    method: route.method,
    url: route.url,
  }
  if (routeModule.schema && typeof routeModule.schema === 'object') {
    baseOptions['schema'] = routeModule.schema
  }

  const userOptions = typeof routeModule.routeOptions === 'function'
    ? (await routeModule.routeOptions(baseOptions)) ?? baseOptions
    : baseOptions

  const {
    method: _method,
    url: _url,
    handler: _handler,
    errorHandler: userErrorHandler,
    ...customOptions
  } = userOptions

  const validationError = routeModule.validationError
  if (typeof validationError === 'function') {
    customOptions.errorHandler = async function domstackValidationErrorHandler (
      /** @type {Error & { validation?: any[] }} */ error,
      /** @type {FastifyRequest} */ request,
      /** @type {FastifyReply} */ reply
    ) {
      if (error && typeof error === 'object' && 'validation' in error && Array.isArray(error.validation)) {
        const pageData = pageDataByRoutePath(pages, route.path)
        const ctx = createRouteContext({
          request,
          reply,
          pages,
          pageData,
          route,
          src,
          routeFilepath: route.filepath,
        })
        const result = await validationError(ctx, error)
        if (reply.sent) return
        if (result === undefined) throw error
        sendRouteResult(reply, result)
        return
      }
      if (typeof userErrorHandler === 'function') {
        return userErrorHandler.call(this, error, request, reply)
      }
      throw error
    }
  } else if (typeof userErrorHandler === 'function') {
    customOptions.errorHandler = userErrorHandler
  }

  return {
    ...customOptions,
    method: route.method,
    url: route.url,
    handler,
  }
}

/**
 * @param {object} params
 * @param {string} params.src
 * @param {DomstackFastifyOptions} params.opts
 * @param {SiteData} params.siteData
 * @param {PageData<any, any, any>[]} params.pages
 * @returns {RouteInfo[]}
 */
function buildPageRoutes ({ src, opts, siteData, pages }) {
  /** @type {RouteInfo[]} */
  const routes = []
  for (const pageInfo of siteData.pages) {
    if (pageInfo.type !== 'route' && !(pageInfo.type === 'md' && pageInfo.outputName !== 'index.html')) {
      continue
    }

    const pageData = pageDataByFilepath(pages, pageInfo.pageFile.filepath)
    routes.push({
      method: 'GET',
      url: routePathToUrl(src, pageInfo.path, {
        outputName: pageInfo.outputName,
        routeParams: opts.routeParams ?? true,
        dirNameRoutePrefix: opts.dirNameRoutePrefix ?? true,
      }),
      filepath: pageInfo.pageFile.filepath,
      relname: pageInfo.pageFile.relname,
      path: pageInfo.path,
      outputRelname: pageInfo.outputRelname,
      page: pageData?.pageInfo ?? pageInfo,
    })
  }
  return routes
}

/**
 * @param {RouteInfo[]} routes
 * @param {PageData<any, any, any>[]} pages
 */
function attachMatchingPages (routes, pages) {
  for (const route of routes) {
    const matchingPage = pageDataByRoutePath(pages, route.path)
    route.page = matchingPage?.pageInfo ?? null
  }
}

/**
 * @param {DomstackFastifyOptions} opts
 * @returns {Promise<{
 *   src: string,
 *   dest: string,
 *   siteData: SiteData,
 *   pages: PageData<any, any, any>[],
 *   globalVars: object,
 *   staticPageFilepaths: Set<string>
 * }>}
 */
async function initializeDomstack (opts) {
  const src = resolve(opts.src)
  const dest = resolve(opts.dest)
  const buildMode = opts.build ?? true

  await mkdir(dest, { recursive: true })

  const siteData = await discoverPages(src, opts)
  throwIfErrors(siteData.errors, `[domstack] Page discovery failed with ${siteData.errors.length} error(s)`)

  const doBuild = await shouldBuild(dest, buildMode)
  if (doBuild && hasClientBundles(siteData)) {
    const esbuildResult = await buildEsbuild(src, dest, siteData, opts)
    throwIfErrors(esbuildResult.errors, '[domstack] esbuild failed')
  }

  if (doBuild) {
    await buildStatic(src, dest, siteData, opts)
  }

  const initResult = await initPages(siteData)
  throwIfErrors(initResult.errors, `[domstack] Page initialization failed with ${initResult.errors.length} error(s)`)

  /** @type {Set<string>} */
  let staticPageFilepaths = new Set()
  if (doBuild) {
    const [staticResult, templateErrors] = await Promise.all([
      buildStaticPages(dest, initResult.pages),
      buildTemplates(dest, siteData, initResult.globalVars, initResult.pages),
    ])
    throwIfErrors(staticResult.errors, '[domstack] Static page build failed')
    throwIfErrors(templateErrors, '[domstack] Template build failed')
    staticPageFilepaths = staticResult.staticFilepaths
  }

  return {
    src,
    dest,
    siteData,
    pages: initResult.pages,
    globalVars: initResult.globalVars,
    staticPageFilepaths,
  }
}

/**
 * Build domstack Fastify outputs without starting a Fastify server.
 *
 * @param {BuildDomstackFastifyOptions} opts
 */
export async function buildDomstackFastify (opts) {
  return initializeDomstack({ ...opts, build: true, watch: false })
}

/**
 * @type {FastifyPluginAsync<DomstackFastifyOptions>}
 */
const domstackFastifyPlugin = async function domstackFastifyPlugin (fastify, opts) {
  const src = resolve(opts.src)
  const dest = resolve(opts.dest)
  const watchMode = opts.watch ?? false
  const buildMode = opts.build ?? true

  await mkdir(dest, { recursive: true })

  fastify.log.info(`[domstack] src: ${src}`)
  fastify.log.info(`[domstack] dest: ${dest}`)

  /** @type {SiteData} */
  let siteData = await discoverPages(src, opts)

  for (const warning of siteData.warnings) {
    fastify.log.warn(`[domstack] ${warning.code}: ${warning.message}`)
  }
  if (siteData.errors.length > 0) {
    for (const err of siteData.errors) fastify.log.error(`[domstack] Page discovery error: ${err.message}`)
    throw new Error(`[domstack] Page discovery failed with ${siteData.errors.length} error(s)`)
  }

  /** @type {BuildContext | null} */
  let esbuildContext = null
  const doBuild = await shouldBuild(dest, buildMode)

  if (doBuild && hasClientBundles(siteData)) {
    if (watchMode) {
      const result = await buildEsbuildWatch(src, dest, siteData, opts, {
        onEnd: () => { fastify.log.info('[domstack] esbuild rebuild complete') }
      })
      esbuildContext = result.context
    } else {
      const esbuildResult = await buildEsbuild(src, dest, siteData, opts)
      if (esbuildResult.errors.length > 0) {
        for (const err of esbuildResult.errors) fastify.log.error(`[domstack] esbuild error: ${JSON.stringify(err)}`)
      }
    }
  }

  if (doBuild) {
    await buildStatic(src, dest, siteData, opts)
  }

  let initResult = await initPages(siteData)
  if (initResult.errors.length > 0) {
    for (const err of initResult.errors) fastify.log.error(`[domstack] Init error: ${err.message}`)
    throw new Error(`[domstack] Page initialization failed with ${initResult.errors.length} error(s)`)
  }

  /** @type {PageData<any, any, any>[]} */
  let pages = initResult.pages
  /** @type {Set<string>} */
  if (doBuild) {
    const [staticResult, templateErrors] = await Promise.all([
      buildStaticPages(dest, pages),
      buildTemplates(dest, siteData, initResult.globalVars, pages),
    ])

    for (const err of staticResult.errors) fastify.log.error(`[domstack] Static page error: ${err.message}`)
    for (const err of templateErrors) fastify.log.error(`[domstack] Template build error: ${err.message}`)
  }

  const routeData = await identifyRoutes(src, {
    ignore: opts.ignore ?? null,
    routeParams: opts.routeParams ?? true,
    dirNameRoutePrefix: opts.dirNameRoutePrefix ?? true,
    autoHooks: opts.autoHooks ?? false,
    autoHooksPattern: opts.autoHooksPattern ?? defaultAutoHooksPattern,
  })
  if (routeData.errors.length > 0) {
    for (const err of routeData.errors) fastify.log.error(`[domstack] Route discovery error: ${err.message}`)
    throw new Error(`[domstack] Route discovery failed with ${routeData.errors.length} error(s)`)
  }
  attachMatchingPages(routeData.routes, pages)

  fastify.log.info(`[domstack] Discovered ${siteData.pages.length} pages, ${routeData.routes.length} method routes, ${Object.keys(siteData.layouts).length} layouts, ${siteData.templates.length} templates`)

  const pageRoutes = buildPageRoutes({ src, opts, siteData, pages })

  for (const route of pageRoutes) {
    const routeModule = route.outputRelname && route.page?.type === 'route'
      ? await import(route.filepath)
      : {}

    const handler = async (/** @type {FastifyRequest} */ request, /** @type {FastifyReply} */ reply) => {
      const pageData = pageDataByFilepath(pages, route.filepath)
      if (!pageData) throw new Error(`Unable to find initialized page for ${route.relname}`)
      const body = await pageData.renderFullPage({ pages, request, reply, state: {} })
      if (reply.sent) return
      reply.type('text/html').send(body)
    }

    const options = await buildRouteOptions({
      route,
      routeModule,
      handler,
      pages,
      src,
    })

    fastify.log.info(`[domstack] Route: ${route.method} ${route.url} -> ${route.relname}`)
    await registerWithRouteHooks(fastify, route, routeData.routeHooks, opts, async app => {
      app.route(/** @type {any} */ (options))
    })
  }

  for (const route of routeData.routes) {
    const routeModule = await import(route.filepath)
    if (typeof routeModule.default !== 'function') {
      throw new Error(`Domstack method route ${route.relname} must export a default handler function`)
    }

    const handler = async (/** @type {FastifyRequest} */ request, /** @type {FastifyReply} */ reply) => {
      const pageData = pageDataByRoutePath(pages, route.path)
      const ctx = createRouteContext({
        request,
        reply,
        pages,
        pageData,
        route,
        src,
        routeFilepath: route.filepath,
      })
      const result = await routeModule.default(ctx)
      sendRouteResult(reply, result)
    }

    const options = await buildRouteOptions({
      route,
      routeModule,
      handler,
      pages,
      src,
    })

    fastify.log.info(`[domstack] Route: ${route.method} ${route.url} -> ${route.relname}`)
    await registerWithRouteHooks(fastify, route, routeData.routeHooks, opts, async app => {
      app.route(/** @type {any} */ (options))
    })
  }

  if (watchMode) {
    fastify.log.info('[domstack] Watch mode enabled for asset/static rebuilds. Route module reloads require process restart.')

    /** @type {Promise<void>} */
    let buildLock = Promise.resolve()
    const enqueue = (/** @type {() => Promise<void>} */ fn) => {
      buildLock = buildLock.then(() => fn().catch(err => {
        fastify.log.error(`[domstack] Watch rebuild error: ${err.message}`)
      }))
    }

    const restartEsbuild = async () => {
      if (esbuildContext) {
        await esbuildContext.dispose()
        esbuildContext = null
      }
      if (hasClientBundles(siteData)) {
        const result = await buildEsbuildWatch(src, dest, siteData, opts, {
          onEnd: () => { fastify.log.info('[domstack] esbuild rebuild complete') }
        })
        esbuildContext = result.context
      }
    }

    const rebuildMainThread = async () => {
      initResult = await initPages(siteData)
      if (initResult.errors.length > 0) {
        for (const err of initResult.errors) fastify.log.error(`[domstack] Init error: ${err.message}`)
        return
      }
      pages = initResult.pages
      attachMatchingPages(routeData.routes, pages)
      const [staticResult, templateErrors] = await Promise.all([
        buildStaticPages(dest, pages),
        buildTemplates(dest, siteData, initResult.globalVars, pages),
      ])
      for (const err of staticResult.errors) fastify.log.error(`[domstack] Static page error: ${err.message}`)
      for (const err of templateErrors) fastify.log.error(`[domstack] Template build error: ${err.message}`)
    }

    const fullRebuild = async () => {
      fastify.log.info('[domstack] Full rebuild triggered...')
      siteData = await discoverPages(src, opts)
      if (siteData.errors.length > 0) {
        for (const err of siteData.errors) fastify.log.error(`[domstack] ${err.message}`)
        return
      }
      await restartEsbuild()
      await buildStatic(src, dest, siteData, opts)
      await rebuildMainThread()
      fastify.log.info('[domstack] Full rebuild complete. Restart the Fastify process for route/schema/hook changes.')
    }

    const pageRebuild = async () => {
      fastify.log.info('[domstack] Page rebuild triggered...')
      await rebuildMainThread()
      fastify.log.info('[domstack] Page rebuild complete. Restart the Fastify process for dynamic JS module changes.')
    }

    const templateOnlyRebuild = async () => {
      fastify.log.info('[domstack] Template rebuild triggered...')
      await rebuildMainThread()
      fastify.log.info('[domstack] Template rebuild complete.')
    }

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

    const watcher = chokidar.watch(src, {
      ignored: (filePath, stats) =>
        Boolean(stats?.isFile() && !/\.(js|mjs|cjs|ts|mts|cts|css|html|md)$/u.test(filePath)),
      persistent: true,
      atomic: 300,
      ignoreInitial: true,
    })

    await once(watcher, 'ready')
    fastify.log.info('[domstack] File watcher ready.')

    const handleChange = async (/** @type {string} */ changedPath) => {
      const base = changedPath.split('/').pop() ?? ''

      if (globalVarsNames.some(n => base === n) || esbuildSettingsNames.some(n => base === n)) {
        fastify.log.info(`[domstack] "${base}" changed -> full rebuild`)
        return fullRebuild()
      }

      if (templateSuffixs.some(s => base.endsWith(s))) {
        fastify.log.info(`[domstack] "${base}" changed -> template rebuild`)
        return templateOnlyRebuild()
      }

      if (
        globalDataNames.some(n => base === n) ||
        markdownItSettingsNames.some(n => base === n) ||
        layoutSuffixs.some(s => base.endsWith(s)) ||
        jsRoutePageNames.some(n => base === n) ||
        jsGetRoutePageNames.some(n => base === n) ||
        !esbuildEntryPoints.has(changedPath)
      ) {
        fastify.log.info(`[domstack] "${base}" changed -> page rebuild`)
        return pageRebuild()
      }

      fastify.log.info(`[domstack] "${base}" changed -> esbuild will rebundle`)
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
        fastify.log.info(`[domstack] "${base}" added/removed -> restarting esbuild + page rebuild`)
        siteData = await discoverPages(src, opts)
        esbuildEntryPoints = buildEsbuildEntryPoints()
        await restartEsbuild()
        await rebuildMainThread()
      } else if (isTemplate) {
        fastify.log.info(`[domstack] "${base}" added/removed -> template rebuild`)
        siteData = await discoverPages(src, opts)
        await templateOnlyRebuild()
      } else {
        fastify.log.info(`[domstack] "${base}" added/removed -> full rebuild`)
        await fullRebuild()
        esbuildEntryPoints = buildEsbuildEntryPoints()
      }
    }

    watcher.on('change', path => enqueue(() => handleChange(path)))
    watcher.on('add', path => enqueue(() => handleAddUnlink(path)))
    watcher.on('unlink', path => enqueue(() => handleAddUnlink(path)))
    watcher.on('error', (err) => fastify.log.error(`[domstack] Watcher error: ${err instanceof Error ? err.message : String(err)}`))

    fastify.addHook('onClose', async () => {
      await watcher.close()
      if (esbuildContext) await esbuildContext.dispose()
    })
  } else {
    fastify.addHook('onClose', async () => {
      if (esbuildContext) await esbuildContext.dispose()
    })
  }
}

export default fp(domstackFastifyPlugin, {
  fastify: '>=5',
  name: '@domstack/fastify',
})
