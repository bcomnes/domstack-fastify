/**
 * @import { FromSchema } from 'json-schema-to-ts'
 */

export const schema = {
  params: /** @type {const} */ ({
    type: 'object',
    properties: {
      id: { type: 'string' },
    },
    required: ['id'],
    additionalProperties: false,
  }),
}

export const vars = { title: 'Blog Post' }

/** @param {{ vars: any, request: any }} params */
export default async function ({ vars, request }) {
  /** @type {FromSchema<typeof schema.params>} */
  const params = /** @type {any} */ (request.params)
  return `<h1>Blog Post: ${params.id}</h1><p>${vars.siteName}</p>`
}
