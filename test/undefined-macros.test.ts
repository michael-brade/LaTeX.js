import { describe, test, expect, vi, afterEach } from 'vitest';
import { parse, HtmlGenerator, SyntaxError } from 'latex.js';


// translate latex with the option ignoreUndefinedMacros; returns the HTML of the body, and what was logged
function translate(latex: string)
{
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const generator = parse(latex, {
        generator: new HtmlGenerator({ hyphenate: false, ignoreUndefinedMacros: true })
    });
    const div = document.createElement('div');
    div.appendChild(generator.domFragment());

    return {
        html: div.querySelector('.body')!.innerHTML,
        warnings: warn.mock.calls.map(args => args.join(" "))
    };
}


describe('undefined macros', () => {

    afterEach(() => { vi.restoreAllMocks(); });

    test('are an error by default', () => {
        expect(() => parse("a \\foo b", { generator: new HtmlGenerator() })).toThrow("unknown macro: \\foo");
        expect(() => parse("\\documentclass{article}\\foo\\begin{document}\\end{document}", {
            generator: new HtmlGenerator({ ignoreUndefinedMacros: false })
        })).toThrow("unknown macro: \\foo");
    });

    test('are ignored in the text, and logged once', () => {
        const { html, warnings } = translate("a \\foo b, \\foo[opt]{arg}, \\textbf{\\bar c}.");

        expect(html).toBe('<p>a b, [opt]arg, <span class="bf">c</span>.</p>');
        expect(warnings).toEqual([
            "warning: unknown macro \\foo ignored",
            "warning: unknown macro \\bar ignored"
        ]);
    });

    test('are no paragraph on their own', () => {
        expect(translate("a\n\n\\foo\n\nb").html).toBe('<p>a</p><p>b</p>');
    });

    test('are ignored in macros defined in the document', () => {
        expect(translate("\\newcommand{\\x}[1]{\\foo #1}a \\x{b}").html).toBe('<p>a b</p>');
    });

    test('are ignored in the preamble along with their arguments', () => {
        const { html, warnings } = translate(String.raw`
            \RequirePackage{fix-cm}
            \documentclass{article}
            \usetikzlibrary{positioning, {a} % comment }
            }
            \newgeometry*{top=1cm}[x]
                {y}
            \newcommand{\x}{b}
            \begin{document}
            a \x
            \end{document}`
        );

        expect(html).toBe('<p>a b</p>');
        expect(warnings).toEqual([
            "warning: unknown macro \\RequirePackage ignored",
            "warning: unknown macro \\usetikzlibrary ignored",
            "warning: unknown macro \\newgeometry ignored"
        ]);
    });

    test('of a document without a preamble that begins with a macro of the document class', () => {
        const { html, warnings } = translate("\\section{A}\\foo b");

        expect(html).toContain("<p>b</p>");
        expect(warnings).toEqual(["warning: unknown macro \\foo ignored"]);
    });

    test('are logged again after a reset', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const generator = new HtmlGenerator({ ignoreUndefinedMacros: true });

        parse("\\foo", { generator });
        generator.reset();
        parse("\\foo", { generator });

        expect(warn).toHaveBeenCalledTimes(2);
    });

    test('other errors remain', () => {
        expect(() => translate("\\begin{foo}\\end{foo}")).toThrow("unknown environment: foo");
        expect(() => translate("\\documentclass{article} text \\begin{document}\\end{document}")).toThrow(SyntaxError);
    });
});
