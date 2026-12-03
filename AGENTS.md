# AGENTS.md

LaTeX.js: a LaTeX → HTML5 translator written in TypeScript, with a PEG grammar (peggy), a Vite library
build, a vitest test suite, and a VitePress website that includes a live playground.

The developer documentation is [docs/development.md](docs/development.md): read it before you change anything. It
covers the setup, the commands, the directory structure, the tests, the website, how `package.json` is generated,
the TypeScript setup, the published types, and the conventions.

The user documentation in `docs/` describes what the code does, so keep it in sync with the code:
[usage.md](docs/usage.md) (CLI, web component, library), [api.md](docs/api.md), [extending.md](docs/extending.md)
(custom macros, macro argument types, document classes and packages) and [limitations.md](docs/limitations.md).
The examples in `test/api/` are included in usage.md.

## Rules

The details are in docs/development.md.

- **Never edit `package.json` by hand.** It is generated from [package.yaml.sh](package.yaml.sh): edit that, run
  `./package.yaml.sh`, then `npm i`. **Every script there must end with ` ;`.**
- The tests and the website use the built library (`dist/`, `bin/`): build first. Coverage (`npm run testc`) needs
  `npm run build`, not `devbuild`.
- When you change the build or the public API, run `npm run build && npm run test-int`.
- Keep `src/parser/latex-parser.pegjs.d.ts` in sync with the grammar.
- Published types must not reference devDependencies; mark internal members that would with `/** @internal */`.
- Don't run `npm run docs` unless you were asked to: it commits to the `gh-pages` worktree `website/`.
- When you change behavior or the API, update `docs/` and `README.md`.
