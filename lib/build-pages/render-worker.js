/**
 * Render worker for domstack-fastify.
 *
 * Runs in a worker thread. Receives serializable render request messages,
 * runs initPages() once (fresh ESM module imports — the worker's module cache
 * is isolated from the main thread), then renders pages on demand.
 *
 * Using a worker thread gives us ESM cache isolation: when the worker is
 * terminated and a new one is spawned (on file change), all modules are
 * re-imported fresh. This is the same strategy domstack uses for buildPages().
 *
 * workerData: { src: string, siteData: SiteData }
 *
 * Message protocol (main → worker):
 * {
 *   type: 'render',
 *   id: string,          // unique request ID for matching responses
 *   pagePath: string,    // pageInfo.pageFile.filepath to uniquely identify which page to render
 *   requestData: RequestData,
 * }
 *
 * Message protocol (worker → main):
 * {
 *   type: 'render-result',
 *   id: string,
 *   html: string,        // on success
 *   error: string,       // on failure (serialized error message)
 *   stack: string,       // on failure
 * }
 */

/**
 * @import { MessagePort } from 'worker_threads'
 * @import { InitPagesResult, RequestData } from './index.js'
 */

import { parentPort, workerData } from 'worker_threads'
import { initPages } from './index.js'

if (!parentPort) throw new Error('render-worker must be run as a worker thread')

/** @type {MessagePort} */
const port = parentPort

const { siteData } = workerData

// Initialize pages once for the lifetime of this worker.
// Fresh ESM imports happen here — the worker's module cache is isolated.
const initPromise = initPages(siteData)

/**
 * @param {InitPagesResult} initResult
 * @param {string} pagePath
 * @param {RequestData} requestData
 * @returns {Promise<string>}
 */
async function renderPage (initResult, pagePath, requestData) {
  const { pages } = initResult

  const pageData = pages.find(p => p.pageInfo.pageFile.filepath === pagePath)
  if (!pageData) throw new Error(`No page found for filepath: "${pagePath}"`)

  // Build a plain-object request stand-in from the serialized request data.
  // Page functions receive this instead of the live FastifyRequest.
  // reply is undefined — page functions should return content, not call reply methods.
  const request = {
    method: requestData.method,
    url: requestData.url,
    params: requestData.params,
    query: requestData.query,
    headers: requestData.headers,
  }

  return pageData.renderFullPage({ pages, request: /** @type {any} */ (request), reply: undefined })
}

port.on('message', async (msg) => {
  if (msg.type !== 'render') return

  const { id, pagePath, requestData } = msg

  try {
    const initResult = await initPromise

    if (initResult.errors.length > 0) {
      const err = /** @type {Error} */ (initResult.errors[0])
      port.postMessage({ type: 'render-result', id, error: err.message, stack: err.stack })
      return
    }

    const html = await renderPage(initResult, pagePath, requestData)
    port.postMessage({ type: 'render-result', id, html })
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err))
    port.postMessage({ type: 'render-result', id, error: e.message, stack: e.stack })
  }
})
