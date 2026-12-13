import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { expect } from 'vitest';

import { decode } from 'he'; // TODO: switch to html-entities (?)
import slugify from 'slugify';
import { parse, HtmlGenerator, SyntaxError as LaTeXSyntaxError, resetSvgIds } from 'latex.js';
import { HtmlValidate, formatterFactory } from "html-validate/node";
// import beautify from 'js-beautify';
import { parse as parseFixtures, type Fixture } from './load-fixtures.ts';
import { takeScreenshot } from './screenshots.ts';

export { launchBrowsers } from './screenshots.ts';


const dirname = path.join(import.meta.dirname, '..');

// the tests of the fixtures in test/fixtures/ and the failure fixtures in test/failures/:
// each of their .tex files is a test file, which vite-plugin-fixtures.ts turns into a test() for
// each fixture that calls fixtureFile() below


/**
 * The tests of the fixtures in a file, each given by the index of the fixture.
 *
 * @param kind     "fixtures" for a file in test/fixtures/, "failures" for one in test/failures/
 * @param file     the path of the file
 * @param input    the content of the file
 */
export function fixtureFile(kind: 'fixtures' | 'failures', file: string, input: string)
{
    const fixtures = parseFixtures(input, '.', file);

    // the name of the file in the names of the files in test/html/ and test/screenshots/: "text.tex", and for a file
    // in a subdirectory "packages - xcolor.tex"
    const name = path.relative(path.join(dirname, kind), file).split(path.sep).join(" - ");

    return {
        html: (i: number) => atFixture(fixtures[i], () => htmlTest(fixtures[i], name)),
        screenshot: (i: number) => atFixture(fixtures[i], () => screenshotTest(fixtures[i], name)),
        failure: (i: number) => atFixture(fixtures[i], () => failureTest(fixtures[i]))
    };
}


// run a test of the fixture; if it fails, add the position of the fixture as the first frame of the error's stack,
// so that the reporter shows it as "❯ test/fixtures/file.tex:line:column", a link in terminals and editors; for a
// SyntaxError of LaTeX.js, it is the position of the error in the fixture's source. The other frames stay, so that
// errors of this driver can still be found.
async function atFixture(fixture: Fixture, run: () => void | Promise<void>): Promise<void>
{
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
function translate(source: string, generator = new HtmlGenerator({ hyphenate: false })): string
{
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
function failureTest(fixture: Fixture): void
{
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
function errorOf(source: string, generator: HtmlGenerator): string
{
    try {
        return "no error, the HTML is: " + translate(source, generator);
    } catch (e) {
        if (e instanceof LaTeXSyntaxError)
            return `line ${e.location.start.line} (column ${e.location.start.column}): ${e.message}`;

        console.error(e);       // for its stack
        return String(e);
    }
}


// line breaks only matter inside <pre>, so keep those and drop the others
function stripLineBreaks(html: string): string {
    return html.split(/(<pre[\s>][\s\S]*?<\/pre>)/).map((part, i) =>
        part.replace(/\r\n|\n|\r/g, i % 2 ? "\n" : "")
    ).join("");
}


// compare the generated html with the fixture's result
function htmlTest(fixture: Fixture, name: string): void
{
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

    htmlIs = decode(stripLineBreaks(htmlIs));
    htmlShould = decode(stripLineBreaks(htmlShould));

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
async function screenshotTest(fixture: Fixture, name: string): Promise<void>
{
    const htmlDoc = parse(fixture.source, {
        generator: new HtmlGenerator({ hyphenate: false })
    }).htmlDocument();

    // create null favicon to make the browser stop looking for one
    const favicon = document.createElement("link");
    favicon.rel = "icon";
    favicon.href = "data:;base64,iVBORw0KGgo=";

    htmlDoc.head.appendChild(favicon);

    const filename = path.join(dirname, 'screenshots', slugify(name + ' ' + fixture.header, {
        remove: /[*+~()'"!:@,{}\\]/g
    }));

    // outerHTML doesn't include the doctype, but without it, the browsers use quirks mode
    await takeScreenshot('<!DOCTYPE html>' + htmlDoc.documentElement.outerHTML, filename);

    // update native LaTeX screenshot
    // latexScreenshot(fixture.source, filename);
}


function latexScreenshot(source: string, filename: string): void
{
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
