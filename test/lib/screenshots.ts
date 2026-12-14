import { inject } from 'vitest'

// the screenshots for the tests, taken by the browsers in Vitest's main process, see browsers.ts


declare module 'vitest' {
    export interface ProvidedContext
    {
        /** the URL of the server of browsers.ts */
        browsers: string;
    }
}


async function request(path: string, body?: string): Promise<void>
{
    const response = await fetch(new URL(path, inject('browsers')), { method: 'POST', body });
    if (!response.ok)
        throw new Error(await response.text());
}


// launch the browsers, if they aren't yet; call it in beforeAll(), so that it has the hook's timeout, not the test's
export function launchBrowsers(): Promise<void>
{
    return request('/launch');
}

// render html in Chrome and Firefox and compare the screenshots with the stored filename.ch.png and filename.ff.png
export function takeScreenshot(html: string, filename: string): Promise<void>
{
    return request('/screenshot?' + new URLSearchParams({ filename }), html);
}
