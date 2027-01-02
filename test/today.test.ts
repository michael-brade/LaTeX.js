import { describe, test, expect, vi, afterEach } from 'vitest';
import { parse, HtmlGenerator, resetSvgIds } from 'latex.js';


// translate LaTeX source into HTML, without hyphenation
function translate(source: string): string
{
    resetSvgIds();

    const div = document.createElement('div');
    div.appendChild(parse(source, { generator: new HtmlGenerator({ hyphenate: false }) }).domFragment().cloneNode(true));
    return div.innerHTML;
}


describe('date macros', () => {

    afterEach(() => {
        vi.useRealTimers();
    });

    test('\\today is the date without the weekday', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2027, 0, 1, 12));

        expect(translate('Today is \\today.'))
            .toBe('<div class="body"><p>Today is January 1, 2027.</p></div>');
    });
});
