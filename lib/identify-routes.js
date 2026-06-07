/**
 * @import { FWStats } from 'async-folder-walker'
 * @import { PageInfo } from './identify-pages.js'
 */
import assert from 'node:assert'
import { basename, resolve } from 'node:path'
import { asyncFolderWalker } from 'async-folder-walker'
import { nodeHasTS } from './helpers/has-ts.js'

const scriptExtensions = nodeHasTS
  ? ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs']
  : ['js', 'mjs', 'cjs']

export const routeMethods = /** @type {const} */ ([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
])

/** @type {Record<RouteMethod, string[]>} */
export const methodRouteFileNames = /** @type {Record<RouteMethod, string[]>} */ (Object.fromEntries(routeMethods.map(method => {
  const lower = method.toLowerCase()
  return [method, scriptExtensions.map(ext => `${lower}.route.${ext}`)]
})))

export const defaultAutoHooksPattern = /^[_.]?auto_?hooks(?:\.(?:ts|js|cjs|mjs|cts|mts))$/iu

/**
 * @typedef {typeof routeMethods[number]} RouteMethod
 */

/**
 * @typedef RouteInfo
 * @property {RouteMethod} method
 * @property {string} url
 * @property {string} filepath
 * @property {string} relname
 * @property {string} path
 * @property {string | null} outputRelname
 * @property {PageInfo | null} page
 */

/**
 * @typedef RouteHookInfo
 * @property {string} filepath
 * @property {string} relname
 * @property {string} path
 */

/**
 * @typedef RouteData
 * @property {RouteInfo[]} routes
 * @property {RouteHookInfo[]} routeHooks
 * @property {Error[]} errors
 */

/**
 * @typedef IdentifyRoutesOptions
 * @property {string[] | null} [ignore]
 * @property {boolean} [routeParams]
 * @property {boolean | ((folderParent: string, folderName: string) => string | false)} [dirNameRoutePrefix]
 * @property {boolean} [autoHooks]
 * @property {RegExp} [autoHooksPattern]
 */

/**
 * Shape the file walker object.
 *
 * @param {FWStats} param
 */
const shaper = ({
  root,
  filepath,
  relname,
  basename,
}) => ({
  root,
  filepath,
  relname,
  basename,
  parentName: relname.slice(0, -(basename.length + 1)),
})

/**
 * @typedef {ReturnType<typeof shaper>} WalkerFile
 */

/**
 * @param {string} segment
 * @param {boolean} routeParams
 * @returns {string}
 */
function applyRouteParams (segment, routeParams) {
  if (!routeParams) return segment
  if (segment.startsWith('__')) return segment.replace(/__([A-Za-z0-9_]+)/gu, ':$1')
  if (segment.startsWith('_') && segment.length > 1) return `:${segment.slice(1)}`
  return segment
}

/**
 * @param {string} segment
 * @returns {string[]}
 */
function splitPrefixSegment (segment) {
  return segment
    .split('/')
    .map(part => part.trim())
    .filter(Boolean)
}

/**
 * Convert a domstack page/action path to a Fastify route URL.
 *
 * @param {string} src
 * @param {string} routePath
 * @param {object} [opts]
 * @param {string} [opts.outputName]
 * @param {boolean} [opts.routeParams]
 * @param {boolean | ((folderParent: string, folderName: string) => string | false)} [opts.dirNameRoutePrefix]
 * @returns {string}
 */
export function routePathToUrl (src, routePath, opts = {}) {
  const routeParams = opts.routeParams ?? true
  const dirNameRoutePrefix = opts.dirNameRoutePrefix ?? true
  const outputName = opts.outputName ?? 'index.html'
  const stem = outputName !== 'index.html' ? outputName.replace(/\.html$/u, '') : null

  /** @type {string[]} */
  const segments = []
  const routeSegments = routePath ? routePath.split('/') : []

  for (let index = 0; index < routeSegments.length; index++) {
    const rawSegment = routeSegments[index]
    if (!rawSegment) continue
    const parentRel = routeSegments.slice(0, index).join('/')

    /** @type {string | false} */
    let prefixSegment
    if (dirNameRoutePrefix === false) {
      prefixSegment = false
    } else if (typeof dirNameRoutePrefix === 'function') {
      prefixSegment = dirNameRoutePrefix(resolve(src, parentRel), rawSegment)
    } else {
      prefixSegment = rawSegment
    }

    if (prefixSegment === false) continue

    for (const part of splitPrefixSegment(prefixSegment)) {
      segments.push(applyRouteParams(part, routeParams))
    }
  }

  if (stem) segments.push(stem)
  return segments.length > 0 ? `/${segments.join('/')}` : '/'
}

/**
 * @param {string | undefined} prefix
 * @param {string} url
 * @returns {string}
 */
export function prefixUrl (prefix, url) {
  const routePrefix = prefix ? `/${prefix.replace(/^\/+|\/+$/gu, '')}` : ''
  if (!routePrefix) return url
  return url === '/' ? `${routePrefix}/` : `${routePrefix}${url}`
}

/**
 * @param {{ [basename: string]: WalkerFile }} files
 * @param {string[]} names
 * @returns {WalkerFile[]}
 */
function getMatches (files, names) {
  /** @type {WalkerFile[]} */
  const matches = []
  for (const name of names) {
    const file = files[name]
    if (file) matches.push(file)
  }
  return matches
}

/**
 * @param {string} src
 * @param {IdentifyRoutesOptions} [opts]
 * @returns {Promise<RouteData>}
 */
export async function identifyRoutes (src, opts = {}) {
  assert(src, 'a src argument is required')

  const walker = asyncFolderWalker([src], {
    statFilter: st => !st.isDirectory(),
    ignore: opts.ignore ?? [],
    shaper,
  })

  /**
   * @type {{ [parentName: string]: { [basename: string]: WalkerFile } }}
   */
  const dirs = {}

  for await (const file of walker) {
    const dir = dirs[file.parentName]
    if (!dir) {
      dirs[file.parentName] = { [file.basename]: file }
    } else {
      dir[file.basename] = file
    }
  }

  /** @type {RouteInfo[]} */
  const routes = []
  /** @type {RouteHookInfo[]} */
  const routeHooks = []
  /** @type {Error[]} */
  const errors = []
  const autoHooksPattern = opts.autoHooksPattern ?? defaultAutoHooksPattern

  for (const [dir, files] of Object.entries(dirs)) {
    for (const file of Object.values(files)) {
      if (opts.autoHooks && autoHooksPattern.test(basename(file.basename))) {
        routeHooks.push({
          filepath: file.filepath,
          relname: file.relname,
          path: dir,
        })
      }
    }

    for (const method of routeMethods) {
      if (method === 'GET') continue

      const matches = getMatches(files, methodRouteFileNames[method])
      if (matches.length > 1) {
        errors.push(new Error(`Duplicate ${method} route files in ${dir || '.'}: ${matches.map(file => file.basename).join(', ')}`))
        continue
      }

      const routeFile = matches[0]
      if (!routeFile) continue

      routes.push({
        method,
        url: routePathToUrl(src, dir, opts),
        filepath: routeFile.filepath,
        relname: routeFile.relname,
        path: dir,
        outputRelname: null,
        page: null,
      })
    }
  }

  const byMethodAndUrl = new Map()
  for (const route of routes) {
    const key = `${route.method} ${route.url}`
    const previous = byMethodAndUrl.get(key)
    if (previous) {
      errors.push(new Error(`Duplicate route ${key}: ${previous.relname} and ${route.relname}`))
      continue
    }
    byMethodAndUrl.set(key, route)
  }

  return { routes, routeHooks, errors }
}

/**
 * @param {RouteHookInfo[]} routeHooks
 * @param {string} routePath
 * @param {object} opts
 * @param {boolean} [opts.autoHooks]
 * @param {boolean} [opts.cascadeHooks]
 * @param {boolean} [opts.overwriteHooks]
 * @returns {RouteHookInfo[]}
 */
export function getRouteHooksForPath (routeHooks, routePath, opts) {
  if (!opts.autoHooks) return []

  const hooksByPath = new Map(routeHooks.map(hook => [hook.path, hook]))
  if (!opts.cascadeHooks) {
    const hook = hooksByPath.get(routePath)
    return hook ? [hook] : []
  }

  /** @type {RouteHookInfo[]} */
  let hooks = []
  const segments = routePath ? routePath.split('/') : []
  for (let index = 0; index <= segments.length; index++) {
    const path = segments.slice(0, index).join('/')
    const hook = hooksByPath.get(path)
    if (!hook) continue
    hooks = opts.overwriteHooks ? [hook] : [...hooks, hook]
  }
  return hooks
}
