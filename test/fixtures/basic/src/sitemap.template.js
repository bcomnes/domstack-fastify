export default async function (/** @type {any} */ { pages }) {
  const urls = pages.map((/** @type {any} */ p) => `  <url><loc>/${p.pageInfo.path}</loc></url>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`
}
