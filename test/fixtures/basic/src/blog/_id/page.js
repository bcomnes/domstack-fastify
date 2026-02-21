export const vars = { title: 'Blog Post' }

export default async function (/** @type {any} */ { vars, request }) {
  return `<h1>Blog Post: ${request.params.id}</h1><p>${vars.siteName}</p>`
}
