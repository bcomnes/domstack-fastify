export const vars = {
  title: 'About',
}

export default async function (/** @type {any} */ { vars }) {
  return `<h1>About</h1><p>This is ${vars.siteName}.</p>`
}
