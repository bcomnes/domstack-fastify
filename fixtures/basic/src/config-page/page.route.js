/**
 * @import { RouteShorthandOptions } from 'fastify'
 */

export const vars = { title: 'Config Page' }

/** @param {RouteShorthandOptions} options */
export function routeOptions (options) {
  return {
    ...options,
    onSend (/** @type {any} */ _req, /** @type {any} */ reply, /** @type {any} */ payload, /** @type {any} */ done) {
      reply.header('x-domstack-test', 'route-options-work')
      done(null, payload)
    },
  }
}

export default function () {
  return '<h1>Config Page</h1>'
}
