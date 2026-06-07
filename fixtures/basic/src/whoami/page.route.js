/**
 * Page that reflects a custom request header back in the response.
 * Tests that request.headers are threaded through to the page function.
 */

export const vars = { title: 'Who Am I' }

/** @type {(params: { vars: any, request: any }) => string} */
export default function ({ vars, request }) {
  const agent = request.headers['x-custom-agent'] ?? 'unknown'
  return `<h1>You are: ${agent}</h1><p>${vars.siteName}</p>`
}
