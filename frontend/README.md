# The Repograde page

React, TypeScript and Vite. The [README of the project](../README.md) says how to
run it, and [docs/TEST_CHECKLIST.md](../docs/TEST_CHECKLIST.md) how to test it.

- `src/lib/routes.ts` lists every address. The build writes the public ones as HTML
  (`vite-plugin-seo.ts`), and the `Caddyfile` has the same list.
- `src/lib/site.ts` has the address of the source.
- After a change of the name or the icon, run `node scripts/brand.mjs`.
