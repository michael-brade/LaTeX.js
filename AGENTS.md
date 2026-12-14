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

## Pitfalls

- **Escapes in the grammar:** some character classes of the grammar contain the escapes `\u2028\u2029`. Edit tools
  that decode escapes in their parameters write the characters instead, and peggy then fails at the `[` of the class.
  After editing the grammar, `grep -nP '[\x{2028}\x{2029}]' src/parser/latex-parser.pegjs` has to print nothing.
  In JavaScript code in the grammar, compare char codes (`c === 0x2028`) instead.
- **`test/fixtures/whitespace.tex`** has to keep a CRLF and a lone CR: `grep -c $'\r' test/fixtures/whitespace.tex`
  prints 2. Edit tools may turn the CRLF into an LF, which a plain `git diff` doesn't show.
- **Error positions:** where the grammar calls the generator decides the column of an error that the call reports. In
  an action, the error begins where the expression of the action begins; in a predicate (`&{ … }`, `!{ … }`), it
  begins at the current position, after what was matched before. The failure fixtures test the column: run them when
  you move such a call.
- **Vitest 5** calls the function of `beforeAll` and `afterAll` as `fn(context, suite)`, and its first parameter has to
  be destructured, e.g. `({}, suite) => …`. Otherwise the suite fails at run time; `tsc` doesn't notice.
- **Expected HTML written by hand:** the space after a section number (`<h2 id="sec-1">1 Name`) is U+2003, an em
  space. Copy such lines from an existing fixture.
- **Firefox** makes a row of a table only as high as its highest cell, without the shift of baseline alignment, so in
  its screenshots a cell of a tabular may overflow into the next row, while Chrome is right. That is a bug in Firefox,
  see limitations.md.

## Checking a Change

- No test covers `docs/showcase.tex`. When you change the parser or the generator, compare its HTML before and after:
  `node bin/latex.js -n -b docs/showcase.tex` prints it. To build the version before, extract it into another
  directory (`git archive <rev> | tar -x -C <dir>`), symlink `node_modules` into it, and run `npm run devbuild` there.
- To check the docs, e.g. for dead links, build them into a temporary directory:
  `npx vitepress build docs --outDir <dir>`. Without `--outDir`, VitePress writes into `website/`, the `gh-pages`
  worktree. It checks the links to pages, but not their `#anchors`. Don't pass `--help` to `vitepress build`: it
  starts a build.
- **Performance of the grammar:** the wall times of single runs vary by more than 10%. Count rule calls instead: build
  with `trace: true` in the options of the peggy plugin in `vite.config.ts`, pass `tracer: { trace(event) { … } }` to
  `parse()`, and count the `rule.enter` events, in total and per rule. For timings, run one process per variant,
  alternating: the best of 20 parses after 5 warm-ups, and the median of 5 such processes. Plain text shows the cost
  of the grammar best, the showcase is dominated by KaTeX and the pictures, and translating all fixtures in a loop
  shows the setup per document.
