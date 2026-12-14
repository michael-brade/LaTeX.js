import path from 'node:path';
import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EOL } from 'node:os';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import type { Browser } from 'puppeteer';
import { launchChrome } from './lib/browsers.ts';
import { takeScreenshot, launchBrowsers } from './lib/screenshots.ts';


const dirname = import.meta.dirname;
const exec = promisify(execFile);

const html = '<!DOCTYPE html><html style="--textwidth: 56.162%; --marginleftwidth: 21.919%; --marginrightwidth: 21.919%; --marginparwidth: 48.892%; --marginparsep: 14.612px; --marginparpush: 6.642px;"><head><title>untitled</title><meta charset="UTF-8"><link type="text/css" rel="stylesheet" href="css/katex.css"><link type="text/css" rel="stylesheet" href="css/size10.css"><link type="text/css" rel="stylesheet" href="css/article.css"><script src="js/base.js"></script></head><body><div class="body"><p>Hi, this is a line of text.</p></div></body></html>' + EOL;

// run a node API example, resolves with its stdout
const runNode = async (file: string) =>
    (await exec('node', [path.join(dirname, file)], { env: { PATH: process.env.PATH } })).stdout;


describe('LaTeX.js API test', () => {

    // the browser API tests open pages in a Chrome of their own: an open page would stop the fonts of the screenshots
    // from loading
    let chrome: Browser;

    beforeAll(async () => { chrome = await launchChrome(); });
    afterAll(() => chrome.close());

    beforeAll(launchBrowsers);

    test('node legacy module API', async () => {
        await expect(runNode('api/node.cjs')).resolves.toBe(html);
    });

    test('node ES6 module API', async () => {
        await expect(runNode('api/node.mjs')).resolves.toBe(html);
    });

    test('browser API', async () => {
        const page = await chrome.newPage();
        await page.goto('file://' + path.join(dirname, 'api/browser.html'));
        expect(await page.$eval('.body', (node: Element) => node.outerHTML))
            .toBe('<div class="body"><p>Hi, this is a line of text.</p></div>');
        await page.close();
    });

    // for a size other than 10pt, 11pt and 12pt, applyLengthsAndGeometryToDom() writes all font sizes and lengths of the
    // size option to the element, as well as the lengths set in the preamble; :root has the defaults of size10.css
    test('browser API with the document embedded in an element', async () => {
        const page = await chrome.newPage();
        try {
            await page.goto('file://' + path.join(dirname, 'api/embedded.html'));
            await page.waitForNetworkIdle();

            const lengths = await page.$eval('#latex', (latex: Element) => {
                const style = (selector: string) => getComputedStyle(latex.querySelector(selector)!);
                return {
                    size:       style('.body').fontSize,
                    parindent:  style('p + p').textIndent,
                    bigskip:    style('.bigskip').marginBottom,
                    leftmargin: style('.list').marginLeft,
                    labelsep:   style('.itemlabel > *').right
                };
            });

            // TeX's pt is 1/72.27in, at 96dpi
            expect(lengths).toEqual({
                size:       '18.597px', // 14pt, document class option
                parindent:  '39.851px', // 30pt, \setlength in the preamble
                bigskip:    '22.316px', // 16.8pt, 12pt of size10.clo scaled by 1.4
                leftmargin: '46.492px', // 35pt, 2.5em
                labelsep:   '9.298px'   // 7pt, 0.5em
            });
        } finally {
            await page.close();     // an open page would stop the other tests' fonts from loading
        }
    });

    test('web component API', async () => {
        const data = await fs.readFile(path.join(dirname, 'api/webcomponent.html'), 'utf8');
        await takeScreenshot(data, path.join(dirname, 'screenshots/webcomponent'));
    });

    test('web component module API', async () => {
        const data = await fs.readFile(path.join(dirname, 'api/webcomponent.module.html'), 'utf8');
        await takeScreenshot(data, path.join(dirname, 'screenshots/webcomponent'));
    });
});
