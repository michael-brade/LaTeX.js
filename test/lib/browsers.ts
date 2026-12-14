import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { TestProject } from 'vitest/node'
import serveHandler from 'serve-handler'
import puppeteer, { Browser, ConsoleMessage, Page } from 'puppeteer'
import { diff } from '@blazediff/core-native'


// The browsers for the screenshots, Chrome and Firefox. Each test file runs in a worker of its own, and Firefox allows
// only one WebDriver BiDi session, so the workers can't share the browsers by connecting to them. Instead, this is a
// globalSetup (see vitest.config.ts): in Vitest's main process, it launches the browsers when the first test needs
// them, and takes the screenshots for the tests, which send it their HTML (see screenshots.ts).

let chrome: Browser;
let firefox: Browser;

let cPage: Page,
    fPage: Page;

let server: http.Server;
let origin: string;

// map for html pages to serve
const htmlRegistry = new Map<string, string>();

// DEBUG=chrome npm test
const DEBUG = process.env.DEBUG as 'chrome' | 'firefox' | undefined;


// the globalSetup: start the server that the tests send their requests to, and that serves the pages to the browsers;
// the browsers are launched by the first request
export default async function setup(project: TestProject): Promise<() => Promise<void>>
{
    server = http.createServer(handle);

    // 127.0.0.1, not localhost: listen() takes the first address of localhost, usually ::1, but fetch() in the workers
    // only gets ::1 if the system has an IPv6 address other than ::1 (AI_ADDRCONFIG), which the CI container hasn't
    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
            resolve();
        });
    });

    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    project.provide('browsers', origin);

    return closeBrowsers;
}


async function handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void>
{
    const url = new URL(request.url || '', `http://${request.headers.host}`);

    // from the tests (screenshots.ts): launch the browsers, or take a screenshot
    if (request.method === 'POST') {
        try {
            let body = "";
            for await (const chunk of request)
                body += chunk;

            if (url.pathname === '/launch')
                await launchBrowsers();
            else if (url.pathname === '/screenshot')
                await takeScreenshot(body, url.searchParams.get('filename')!);
            else
                throw new Error(`unknown request ${url.pathname}`);

            response.writeHead(200);
            response.end();
        } catch (e: any) {
            response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end(e?.message ?? String(e));
        }
        return;
    }

    // from the browsers: the page to take a screenshot of, and the CSS and fonts of the dist directory
    const testId = url.searchParams.get('testId');

    // if a test-ID was given and the registry has it, serve it
    if (testId && htmlRegistry.has(testId)) {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(htmlRegistry.get(testId));
        return;
    }

    // redirect from /dist to /
    await serveHandler(request, response, {
        public: process.cwd() + "/dist",
        redirects: [
            { source: "/dist/:file", destination: "/:file", type: 301 },
            { source: "/dist/:dir/:file", destination: "/:dir/:file", type: 301 }
        ]
    });
}


// launch Chrome; also for the tests that need a Chrome of their own
export function launchChrome(): Promise<Browser>
{
    return puppeteer.launch({
        browser: 'chrome',
        headless: DEBUG != 'chrome',
        devtools: DEBUG === 'chrome',
        dumpio: false,
        // CI runs the tests in a container as root, where Chrome only starts without its sandbox (and the
        // container can't allow the unprivileged user namespaces it needs); GitHub Actions always sets CI
        args: process.env.CI ? ['--no-sandbox'] : [],
    });
}


let launched: Promise<void> | undefined;

// launch the browsers, only once
function launchBrowsers(): Promise<void>
{
    return launched ??= launch();
}

async function launch(): Promise<void>
{
    chrome = await launchChrome();

    firefox = await puppeteer.launch({
        browser: 'firefox',
        headless: DEBUG != 'firefox',
        devtools: DEBUG === 'firefox',
        dumpio: false
    });

    cPage = (await chrome.pages())[0]; // there is always one page available
    cPage.setViewport({
        width: 1000,
        height: 1,
        deviceScaleFactor: 2
    });
    fPage = (await firefox.pages())[0];
    fPage.setViewport({
        width: 1000,
        height: 1,
        deviceScaleFactor: 2
    });

    // this runs in the main process, so the message has to tell which page and URL it is about
    const logErrors = (browserName: string, page: Page) => (msg: ConsoleMessage) => {
        if (msg.type() === 'error')
            console.error(`Error in ${browserName}: `, msg.text(), msg.location().url ?? '',
                          `(page ${new URL(page.url()).searchParams.get('testId') ?? page.url()})`);
    };
    cPage.on('console', logErrors('chrome', cPage));
    fPage.on('console', logErrors('firefox', fPage));


    const handleDisconnect = (browserName: string) => async () => {
        if (DEBUG === browserName) {
            console.log(`\n🛑 Browser [${browserName}] was closed. Shutting down server...`);

            if (server)
                server.close();

            process.exit(0);
        }
    };

    chrome.on("disconnected", handleDisconnect('chrome'));
    firefox.on("disconnected", handleDisconnect('firefox'));
}

// the globalSetup's teardown
async function closeBrowsers(): Promise<void>
{
    if (launched) {
        await launched.catch(() => {});     // the tests have reported the error already

        // only close if we are not debugging
        if (DEBUG !== 'chrome')   await chrome?.close();
        if (DEBUG !== 'firefox')  await firefox?.close();
    }
    if (!DEBUG)
        server.close();
}

let oxipngMissing = false;

// write a screenshot and compress it losslessly with oxipng (if installed); the screenshots are compared by
// their decoded pixels, so an optimized file still compares identical to the browser's output
async function writePng(file: string, png: Uint8Array): Promise<void>
{
    fs.writeFileSync(file, png);

    if (oxipngMissing)
        return;

    try {
        await promisify(execFile)('oxipng', ['-o', 'max', '--strip', 'safe', '-q', file]);
    } catch (e: any) {
        if (e.code === 'ENOENT') {
            oxipngMissing = true;
            console.warn('oxipng is not installed, screenshots are not optimized');
        } else
            console.warn(`oxipng failed, ${file} is not optimized: ${e.message}`);
    }
}

// compare a new screenshot (PNG bytes) with the stored filename.png; if they differ, keep the new one as
// filename.new.png and the difference as filename.diff.png
async function compareScreenshots(filename: string, screenshot: Uint8Array): Promise<void>
{
    const stored = filename + '.png';
    const newFile = filename + '.new.png';
    const diffFile = filename + '.diff.png';

    // if no screenshot exists yet, use this new one
    if (!fs.existsSync(stored)) {
        await writePng(stored, screenshot);
        return;
    }

    // leftovers of an earlier failed run
    fs.rmSync(newFile, { force: true });
    fs.rmSync(diffFile, { force: true });

    // the diff file is only written if the images differ; "oklab" counts like pixelmatch
    const result = await diff(stored, screenshot, {
        threshold: 0,
        metric: 'oklab',
        render: { diffColorAlt: [0, 255, 0] },     // pixels that got darker: green, lighter: red
        output: diffFile
    });

    if (result.kind === 'compared' && result.identical)
        return;

    // optimized as well, so that it can be accepted by just renaming it to filename.png
    await writePng(newFile, screenshot);

    if (result.kind === 'compared')
        throw new Error(`screenshots differ by ${result.count} pixels - see ${filename + '.*.png'}`);
    if (result.kind === 'dimension-mismatch')
        throw new Error(`screenshot size changed from ${result.a.width}x${result.a.height} to ` +
                        `${result.b.width}x${result.b.height} - see ${filename + '.*.png'}`);
    throw new Error(`comparing screenshots failed: ${result.message}`);
}


// the screenshots of the tests are taken one after the other, since each browser has one page: another open page
// would stop the fonts of the page from loading
let queue: Promise<void> = Promise.resolve();

function takeScreenshot(html: string, filename: string): Promise<void>
{
    const screenshot = queue.then(() => screenshotOf(html, filename));
    queue = screenshot.catch(() => {});
    return screenshot;
}

// render html and take screenshot
async function screenshotOf(html: string, filename: string): Promise<void>
{
    await launchBrowsers();

    htmlRegistry.set(filename, html);

    const screenshotPage = async (page: Page) => {
        await page.goto(`${origin}/?testId=${encodeURIComponent(filename)}`, { waitUntil: 'load' });
        await page.addStyleTag({ content: ".body { border: .4px solid; height: max-content; }" });

        // wait for fonts to be loaded
        await page.evaluate(() => document.fonts.ready);

        const bodyElement = await page.$('body');
        if (!bodyElement) throw new Error("Body element not found");

        // find the real hight of the page and adjust viewport
        // const boundingBox = await bodyElement.boundingBox();
        // if (!boundingBox) throw new Error("Could not calculate bounding box");

        // await page.setViewport({
        //     width: 1000,
        //     height: Math.ceil(boundingBox.height),
        //     deviceScaleFactor: 2
        // });

        return await bodyElement.screenshot({
            omitBackground: page.browser() == chrome
        });
    };

    // parallel screenshots for speed
    const [cScreenshot, fScreenshot] = await Promise.all([
        screenshotPage(cPage),
        screenshotPage(fPage)
    ]);

    // compare both, even if one differs, so that each browser gets its .new.png/.diff.png
    const results = await Promise.allSettled([
        compareScreenshots(`${filename}.ch`, cScreenshot),
        compareScreenshots(`${filename}.ff`, fScreenshot)
    ]);

    // only delete the page again when not debugging
    if (!DEBUG)
        htmlRegistry.delete(filename);

    const errors = results.flatMap(r => r.status === 'rejected' ? [r.reason.message] : []);
    if (errors.length)
        throw new Error(errors.join('\n'));
}
