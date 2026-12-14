import path from 'node:path'

import type { Plugin } from 'vite'

import { parse, type Fixture } from './load-fixtures.ts'


// The .tex files in test/fixtures/ and test/failures/ are test files (see "include" in vitest.config.ts): this plugin
// turns each into a module with a test() for each fixture, which runs the fixture with fixture-tests.ts.
//
// Every test() is a literal call in the line of its fixture's header, and the source map maps each line to the same
// line of the .tex file. So Vitest's static analysis, which the VS Code extension uses to show the tests before they
// run, finds all fixtures, and the location of each test, there and when it runs, is its header.
export default function fixturesPlugin(): Plugin
{
    let root: string;

    return {
        name: 'latex-fixtures',

        configResolved(config)
        {
            root = config.root;
        },

        transform: {
            filter: {
                id: /\.tex$/
            },

            handler(input: string, file: string)
            {
                const kind = path.relative(path.join(root, 'test'), file).split(path.sep)[0];
                if (kind !== 'fixtures' && kind !== 'failures')
                    return;

                let lib = path.relative(path.dirname(file), path.join(root, 'test', 'lib', 'fixture-tests.ts'));
                lib = './' + lib.split(path.sep).join('/');

                const fixtures = parse(input, '.', file);

                // line 1: the imports and the fixtures of the file
                const lines = [
                    `import { describe, test, beforeAll } from "vitest"; ` +
                    `import { fixtureFile, launchBrowsers } from ${JSON.stringify(lib)}; ` +
                    `const fixtures = fixtureFile("${kind}", ${JSON.stringify(file)}, ${JSON.stringify(input)});`
                ];

                // the header of the first fixture may be in line 1 too
                fixtures.forEach((fixture, i) => {
                    const { line } = fixture.position();
                    while (lines.length < line)
                        lines.push('');

                    lines[line - 1] += ' ' + tests(kind, fixture, i);
                });

                return {
                    code: lines.join('\n'),
                    map: {
                        version: 3,
                        sources: [path.basename(file)],     // relative to the module, see vite-plugin-peggy.ts
                        sourcesContent: [input],
                        names: [],
                        // each line, from its first column, is the same line of the .tex file, from its first column
                        mappings: 'AAAA' + ';AACA'.repeat(lines.length - 1)
                    }
                };
            }
        }
    };
}


// the test of a fixture, and with "#" a suite of its HTML and screenshot tests; the suite launches the browsers, if
// they aren't yet (see screenshots.ts)
function tests(kind: 'fixtures' | 'failures', fixture: Fixture, i: number): string
{
    // "!": run all tests except those with attribute "!"
    // "+": run only those tests with attribute "+"
    const test = fixture.attrs.has('!') ? 'test.skip'
               : fixture.attrs.has('+') ? 'test.only'
               : 'test';

    const name = nameLiteral(fixture.header || 'fixture number ' + fixture.id);

    if (kind === 'failures')
        return `${test}(${name}, () => fixtures.failure(${i}));`;

    if (!fixture.attrs.has('#'))
        return `${test}(${name}, () => fixtures.html(${i}));`;

    return `describe(${name}, () => { beforeAll(launchBrowsers); ` +
        `${test}("html", () => fixtures.html(${i})); ` +
        `${test}("screenshot", () => fixtures.screenshot(${i})); });`;
}


// Vitest's static analysis takes the name of a test from the source text of its string literal without unescaping it,
// and the VS Code extension runs a single test by its name; so the literal must not need escapes. A name has no line
// breaks, and the quote is one that isn't in the name; but a backslash always needs one, so it is replaced with the
// lookalike U+29F5 (reverse solidus operator), e.g. "⧵par at the beginning of a paragraph".
function nameLiteral(name: string): string
{
    name = name.replaceAll('\\', '⧵');

    const quote = ['"', "'", '`'].find(q => !name.includes(q) && !(q === '`' && name.includes('${')));
    return quote ? quote + name + quote : JSON.stringify(name);
}
