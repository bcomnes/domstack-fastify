export const dynamic = false
export const vars = { title: 'Static Page' }

export default async function () {
  return '<p>This page is statically pre-rendered.</p>'
}
