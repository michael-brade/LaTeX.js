import { Args, Macro } from '../../macros.ts'
import { Length } from '../../types.ts';

import { Report } from './report.ts'


export class Book extends Report
{
    public static css = "css/book.css";

    // \@mainmatter in book.cls
    private _mainmatter: boolean;

    constructor(...args: ConstructorParameters<typeof Report>)
    {
        super(...args);

        this._mainmatter = true;

        const len = (value: number, unit: string) => new Length(this.g, value, unit);
        const pt = (value: number) => len(value, "pt");

        const clo = this.g.sizeOption.size;

        //// margins
        this.g.setLength("marginparsep", pt(clo.marginparsepBook));

        // 1 inch
        const inch = len(1, "in");

        // in px
        const margins = this.g.length("paperwidth").sub(this.g.length("textwidth"));

        let marginparwidth = margins.mul(0.5).sub(this.g.length("marginparsep")).sub(inch.mul(0.8));
        if (marginparwidth.cmp(inch.mul(2)) > 0)
            marginparwidth = inch.mul(2);
        this.g.setLength("marginparwidth", marginparwidth);
    }

    @Macro("V")
    @Args("s", "X", "o?", "g")
    chapter(s: any, toc: any, ttl: any)
    {
        const unnumbered = s || !this._mainmatter;
        return [ this._startsection("chapter", 0, unnumbered, toc, ttl) ];
    }

    // book in LaTeX has no abstract
    @Macro("V")
    override abstract(): never
    {
        this.g.error("book: environment abstract undefined");
    }

    @Macro("V")
    frontmatter(): void
    {
        this._mainmatter = false;
    }

    @Macro("V")
    mainmatter(): void
    {
        this._mainmatter = true;
    }

    @Macro("V")
    backmatter(): void
    {
        this._mainmatter = false;
    }
}
