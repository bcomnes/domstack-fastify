/**
 * @import { FromSchema } from 'json-schema-to-ts'
 */

export const schema = {
  querystring: /** @type {const} */ ({
    type: 'object',
    properties: {
      name: { type: 'string' },
    },
    required: ['name'],
    additionalProperties: false,
  }),
}

export const vars = { title: 'Greet' }

/** @param {{ vars: any, request: any }} params */
export default function ({ vars, request }) {
  /** @type {FromSchema<typeof schema.querystring>} */
  const query = /** @type {any} */ (request.query)
  return `<h1>Hello, ${query.name}!</h1><p>${vars.siteName}</p>`
}
