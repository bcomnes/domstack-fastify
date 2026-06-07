import neostandard, { resolveIgnoresFromGitignore } from 'neostandard'

/** @type {any[]} */
const config = neostandard({
  ignores: [
    ...resolveIgnoresFromGitignore(),
  ],
})

export default config
