import { Args, Macro } from '../../macros.ts'
import { Elements } from "../../generator/generator.ts";

import { Base, type SectionKind } from './base.ts'


export class Report extends Base
{
    public static css = "css/book.css";

    constructor(...args: ConstructorParameters<typeof Base>)
    {
        super(...args);

        this.g.newCounter("chapter");
        this.g.addToReset("section", "chapter");

        this.g.setCounter("secnumdepth", 2);
        this.g.setCounter("tocdepth", 2);

        this.g.addToReset("figure", "chapter");
        this.g.addToReset("table", "chapter");
        this.g.addToReset("equation", "chapter");
        this.g.addToReset("footnote", "chapter");
    }

    chaptername() { return [ "Chapter" ]; }
    bibname() { return [ "Bibliography" ]; }

    @Macro("V")
    @Args("s", "X", "o?", "g")
    part(s: any, toc: any, ttl: any)
    {
        return [ this._startsection("part", -1, s, toc, ttl) ];
    }

    @Macro("V")
    @Args("s", "X", "o?", "g")
    chapter(s: any, toc: any, ttl: any)
    {
        return [ this._startsection("chapter", 0, s, toc, ttl) ];
    }

    // a numbered chapter heading starts with "Chapter n" on its own line (in LaTeX: \@makechapterhead)
    protected override _numberedHeading(sec: SectionKind, ttl: unknown): unknown[]
    {
        if (sec !== "chapter")
            return super._numberedHeading(sec, ttl);

        // inline because HTML doesn't allow a block in a heading; CSS fixes the display
        const chaphead = this.g.create(Elements.inline, [
            ...this.g.macro("chaptername"),
            this.g.createText(this.g.symbol("space")),
            ...this.g.macro("thechapter")
        ], "chapterhead");

        // the space is irrelevant for display, but it fixes the DOM's textContent, which
        // otherwise would return "Chapter 1A Chapter"
        return [ chaphead, this.g.createText(this.g.symbol("space")), ttl ];
    }

    protected override _unnumberedHeading(ttl: unknown): unknown[]
    {
        return this.chapter(true, undefined, ttl);
    }

    thechapter()
    {
        return [ this.g.arabic(this.g.counter("chapter")) ];
    }

    // \thechapter is expanded as a macro, so that \appendix can redefine it

    thesection()
    {
        return [ ...this.g.macro("thechapter"), ".", this.g.arabic(this.g.counter("section")) ];
    }

    thefigure()
    {
        const prefix = this.g.counter("chapter") > 0 ? [...this.g.macro("thechapter"), "."] : [];
        return [ ...prefix, this.g.arabic(this.g.counter("figure")) ];
    }

    thetable()
    {
        const prefix = this.g.counter("chapter") > 0 ? [...this.g.macro("thechapter"), "."] : [];
        return [ ...prefix, this.g.arabic(this.g.counter("table")) ];
    }

    theequation()
    {
        const prefix = this.g.counter("chapter") > 0 ? [...this.g.macro("thechapter"), "."] : [];
        return [ ...prefix, this.g.arabic(this.g.counter("equation")) ];
    }


    @Macro("V")
    appendix(): void
    {
        this.g.setCounter("chapter", 0);
        this.g.setCounter("section", 0);

        // in LaTeX: \renewcommand\@chapapp{\appendixname} and \renewcommand\thechapter{\@Alph\c@chapter}
        this.g.newcommand("chaptername", () => this.appendixname());
        this.g.newcommand("thechapter", () => [ this.g.Alph(this.g.counter("chapter")) ]);
    }
}
