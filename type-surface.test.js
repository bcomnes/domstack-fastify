// @ts-check

/**
 * @import {
 *   MethodRouteFunctionForSchema,
 *   PagePartials,
 *   RoutePageFunction,
 * } from './index.js'
 */

export const routeSchema = {
  params: /** @type {const} */ ({
    type: 'object',
    required: ['id'],
    additionalProperties: false,
    properties: {
      id: { type: 'string' },
    },
  }),
  querystring: /** @type {const} */ ({
    type: 'object',
    required: ['page'],
    additionalProperties: false,
    properties: {
      page: { type: 'number' },
    },
  }),
  body: /** @type {const} */ ({
    type: 'object',
    required: ['title'],
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1 },
    },
  }),
  headers: /** @type {const} */ ({
    type: 'object',
    required: ['x-request-id'],
    additionalProperties: true,
    properties: {
      'x-request-id': { type: 'string' },
    },
  }),
}

/** @type {MethodRouteFunctionForSchema<typeof routeSchema>} */
export function typedMethodRoute (ctx) {
  const title = ctx.body.title.toUpperCase()
  const id = ctx.params.id.toUpperCase()
  const page = ctx.query.page.toFixed(0)
  const requestId = ctx.headers['x-request-id'].toUpperCase()

  // @ts-expect-error `title` is inferred as a string from JSON Schema.
  ctx.body.title.toFixed()

  // @ts-expect-error `page` is inferred as a number from JSON Schema.
  ctx.query.page.toUpperCase()

  return ctx.json({ id, page, requestId, title })
}

/** @type {RoutePageFunction} */
export function typedPage ({ data, request, state }) {
  return `<p>${request?.method ?? ''}${state?.['message'] ?? ''}${data?.count ?? ''}</p>`
}

/** @type {PagePartials} */
export const typedPartials = {
  form ({ state }) {
    return `<form>${state['errors']?.title ?? ''}</form>`
  },
}
