import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';

import { decode } from 'he'; // TODO: switch to html-entities (?)
import slugify from 'slugify';
import { parse, HtmlGenerator, SyntaxError as LaTeXSyntaxError, resetSvgIds } from 'latex.js';
import { HtmlValidate, formatterFactory } from "html-validate/node";
// import beautify from 'js-beautify';
import { load as loadFixture, type Fixture } from './lib/load-fixtures.ts';
import { takeScreenshot, launchBrowsers, closeBrowsers } from './lib/browsers.ts';


const dirname = import.meta.dirname;


describe('LaTeX.js fixtures', () => {
    beforeAll(launchBrowsers);
    afterAll(closeBrowsers);

    describeFixtures(path.join(dirname, 'fixtures'), runFixture);
});


describe('LaTeX.js failure fixtures', () => {
    describeFixtures(path.join(dirname, 'failures'), runFailure);
});


// a suite for each file in dir, and for each subdirectory a suite with a suite for each of its files
function describeFixtures(dir: string, run: (fixture: Fixture, name: string) => void): void {
    const subdirs: string[] = [];

    fs.readdirSync(dir).forEach((name: string) => {
        const fixtureFile = path.join(dir, name);
        const stat = fs.statSync(fixtureFile);
        if (stat.isDirectory()) {
            subdirs.push(name);
            return;
        }

        describe(name, () => {
            loadFixture(fixtureFile).fixtures.forEach((fixture: Fixture) => {
                run(fixture, name);
            });
        });
    });

    // now do the subdirs
    subdirs.forEach((subdir) => {
        describe(subdir, () => {
            fs.readdirSync(path.join(dir, subdir)).forEach((name) => {
                describe(name, () => {
                    const fixtureFile = path.join(dir, subdir, name);
                    loadFixture(fixtureFile).fixtures.forEach((fixture: Fixture) => {
                        run(fixture, subdir + " - " + name);
                    });
                });
            });
        });
    });
}


// "!": run all tests except those with attribute "!"
// "+": run only those tests with attribute "+"
function testFn(fixture: Fixture) {
    return fixture.attrs.has("!") ? test.skip
         : fixture.attrs.has("+") ? test.only
         : test;
}


function runFixture(fixture: Fixture, name: string): void {
    const _test = testFn(fixture);

    const title = fixture.header || 'fixture number ' + fixture.id;

    // make a screenshot by adding the attribute "#": then the fixture is a suite with
    // the tests "html" and "screenshot", otherwise just the html test
    if (fixture.attrs.has("#")) {
        describe(title, () => {
            _test('html', () => atFixture(fixture, () => htmlTest(fixture, name)));
            _test('screenshot', () => atFixture(fixture, () => screenshotTest(fixture, name)));
        });
    } else {
        _test(title, () => atFixture(fixture, () => htmlTest(fixture, name)));
    }
}


function runFailure(fixture: Fixture): void {
    testFn(fixture)(fixture.header || 'fixture number ' + fixture.id, () => atFixture(fixture, () => failureTest(fixture)));
}


// run a test of the fixture; if it fails, add the position of the fixture as the first frame of the error's stack,
// so that the reporter shows it as "❯ test/fixtures/file.tex:line:column", a link in terminals and editors; for a
// SyntaxError of LaTeX.js, it is the position of the error in the fixture's source. The other frames stay, so that
// errors of this driver can still be found.
async function atFixture(fixture: Fixture, run: () => void | Promise<void>): Promise<void> {
    try {
        await run();
    } catch (e) {
        if (e instanceof Error && e.stack) {
            const { line, column } = fixture.position(
                e instanceof LaTeXSyntaxError ? e.location.start.offset : undefined
            );

            const stack = e.stack.split("\n");
            const firstFrame = stack.findIndex(l => /^\s+at /.test(l));
            stack.splice(firstFrame < 0 ? stack.length : firstFrame, 0, `    at ${fixture.file}:${line}:${column}`);
            e.stack = stack.join("\n");
        }
        throw e;
    }
}


// translate LaTeX source into HTML, without hyphenation
function translate(source: string, generator = new HtmlGenerator({ hyphenate: false })): string {
    resetSvgIds();      // the ids of SVG elements are counted globally

    const div = document.createElement('div');
    div.appendChild(parse(source, { generator }).domFragment().cloneNode(true));
    return div.innerHTML;
}


// translated by the generator of each failure fixture after its error and reset(), and compared with a new generator
const afterResetSource = String.raw`\section{Section}
Text, {\bfseries bold}, a footnote\footnote{Note.}, and a list:
\begin{itemize}
\item item
\end{itemize}`;


// compare the error with the fixture's result; the playground reuses its generator after an error, so after reset(),
// the generator has to fail with the same error again, and then translate another document like a new generator
function failureTest(fixture: Fixture): void {
    const errorShould = fixture.result.replace(/\r\n|\r/g, "\n").trim();
    const generator = new HtmlGenerator({ hyphenate: false });

    expect(errorOf(fixture.source, generator)).toBe(errorShould);

    generator.reset();
    expect(errorOf(fixture.source, generator), "after reset()").toBe(errorShould);

    generator.reset();
    expect(translate(afterResetSource, generator), "the next document after reset()")
        .toBe(translate(afterResetSource));
}


// translate source, which has to fail, and return the error the way failure fixtures have it: a SyntaxError of
// LaTeX.js with its position, as "line 2 (column 12): message"; any other error, most likely a bug, as
// "TypeError: message"
function errorOf(source: string, generator: HtmlGenerator): string {
    try {
        return "no error, the HTML is: " + translate(source, generator);
    } catch (e) {
        if (e instanceof LaTeXSyntaxError)
            return `line ${e.location.start.line} (column ${e.location.start.column}): ${e.message}`;

        console.error(e);       // for its stack
        return String(e);
    }
}


// compare the generated html with the fixture's result
function htmlTest(fixture: Fixture, name: string): void {
    let htmlIs: string;
    let htmlShould: string;

    try {
        htmlIs = translate(fixture.source);
        htmlShould = fixture.result;
    } catch (e: any) {
        if (e.location) {
            const lines = fixture.source.split(/\r\n|\n|\r/);
            e.message = `${e.message} at line ${e.location.start.line} (column ${e.location.start.column}): ${
                lines[e.location.start.line - 1]
            }`;
        }
        throw e;
    }

    htmlIs = decode(htmlIs.replace(/\r\n|\n|\r/g, ""));
    htmlShould = decode(htmlShould.replace(/\r\n|\n|\r/g, ""));

    // if the test failed, write its actual html output to test/html/
    if (htmlIs !== htmlShould) {
        const filename = path.join(dirname, 'html', slugify(name + ' ' + fixture.header, {
            remove: /[*+~()'"!:@,{}\\]/g
        }));
        try {
            fs.mkdirSync(path.dirname(filename), { recursive: true });
        } catch {}
        fs.writeFileSync(filename, htmlIs);
    }

    // htmlIs = beautify.html(htmlIs);
    // htmlShould = beautify.html(htmlShould);
    expect(htmlIs).toBe(htmlShould);

    const htmlvalidate = new HtmlValidate({
        extends: ['html-validate:recommended'],
        rules: {
            'no-inline-style': 'off',
        },
    });
    const report = htmlvalidate.validateStringSync(fixture.result, name + ' ' + fixture.header);

    const textFormatter = formatterFactory('text');

    expect(report.valid, textFormatter(report.results)).toBe(true);
}


// render the fixture in chrome and firefox and compare with the stored screenshots
async function screenshotTest(fixture: Fixture, name: string): Promise<void> {
    const htmlDoc = parse(fixture.source, {
        generator: new HtmlGenerator({ hyphenate: false })
    }).htmlDocument();

    // create null favicon to make the browser stop looking for one
    const favicon = document.createElement("link");
    favicon.rel = "icon";
    favicon.href = ";base64,iVBORw0KGgo=";

    htmlDoc.head.appendChild(favicon);

    const filename = path.join(dirname, 'screenshots', slugify(name + ' ' + fixture.header, {
        remove: /[*+~()'"!:@,{}\\]/g
    }));

    // outerHTML doesn't include the doctype, but without it, the browsers use quirks mode
    await takeScreenshot('<!DOCTYPE html>' + htmlDoc.documentElement.outerHTML, filename);

    // update native LaTeX screenshot
    // latexScreenshot(fixture.source, filename);
}


function latexScreenshot(source: string, filename: string): void {
    const process = spawn(path.join(dirname, 'latex2png.sh'), [filename + ".latex.png"]);

    let stdout = "";
    let stderr = "";

    process.stdout.on('data', (data: Buffer) => {
        stdout += data.toString();
    });

    process.stderr.on('data', (data: Buffer) => {
        stderr += data.toString();
    });

    process.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
        if (code !== 0) {
            console.warn("latex screenshot failed: " + code);
            console.log("#### std err output: " + stderr);
        }
    });

    process.on('error', (err: Error) => {
        process.removeAllListeners('exit');
        console.warn("latex screenshot failed: " + err);
    });

    process.stdin.write(source);
    process.stdin.end();
}
