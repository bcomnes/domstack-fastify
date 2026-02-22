export const vars = {
  title: 'Home',
}

export default async function (/** @type {any} */ { vars, request }) {
  const requestInfo = request ? `<!-- served by fastify: ${request.method} ${request.url} -->` : ''
  return `<h1>${vars.siteName}</h1><p>Welcome home.</p>${requestInfo}`
}
