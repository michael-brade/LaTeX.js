import { Elements, type Generator } from "../../generator/generator.ts"
import { Args, Macro } from "../../macros.ts"
import type { PackageOpts } from "../../options.ts";
import { Length } from "../../types.ts"
import { sizeOption, classLengths, fixedLengths } from "./size.ts"


export type SectionKind =
  | "part"
  | "chapter"
  | "section"
  | "subsection"
  | "subsubsection"
  | "paragraph"
  | "subparagraph";


// Base class for all standard documentclasses
export class Base
{
    public g: Generator;

    // TODO: do we even need the options property outside of the CTOR? DocumentInfo stores them as well
    protected readonly options: PackageOpts;


    constructor(generator: Generator, options?: PackageOpts)
    {
        this.g = generator;
        this.options = options ?? new Map();

        this.g.newCounter("part");
        this.g.newCounter("section");
        this.g.newCounter("subsection", "section");
        this.g.newCounter("subsubsection", "subsection");
        this.g.newCounter("paragraph", "subsubsection");
        this.g.newCounter("subparagraph", "paragraph");

        this.g.newCounter("figure");
        this.g.newCounter("table");

        const pt = (value: number) => new Length(this.g, value, "pt");
        const len = (value: number, unit: string) => new Length(this.g, value, unit);

        // default: letterpaper, 10pt, onecolumn, oneside
        this.g.setLength("paperheight", len(11, "in"));
        this.g.setLength("paperwidth", len(8.5, "in"));

        let size = 10;

        this.options.forEach((v: any, k: string) => {
            switch (k) {
                case "oneside":
                    break;
                case "twoside": // twoside doesn't make sense in single-page HTML
                    break;
                case "onecolumn": // TODO
                    break;
                case "twocolumn":
                    break;
                case "titlepage": // TODO
                    break;
                case "notitlepage":
                    break;
                case "fleqn":
                    break;
                case "leqno":
                    break;

                case "a4paper":
                    this.g.setLength("paperheight", len(297, "mm"));
                    this.g.setLength("paperwidth", len(210, "mm"));
                    break;
                case "a5paper":
                    this.g.setLength("paperheight", len(210, "mm"));
                    this.g.setLength("paperwidth", len(148, "mm"));
                    break;
                case "b5paper":
                    this.g.setLength("paperheight", len(250, "mm"));
                    this.g.setLength("paperwidth", len(176, "mm"));
                    break;
                case "letterpaper":
                    this.g.setLength("paperheight", len(11, "in"));
                    this.g.setLength("paperwidth", len(8.5, "in"));
                    break;
                case "legalpaper":
                    this.g.setLength("paperheight", len(14, "in"));
                    this.g.setLength("paperwidth", len(8.5, "in"));
                    break;
                case "executivepaper":
                    this.g.setLength("paperheight", len(10.5, "in"));
                    this.g.setLength("paperwidth", len(7.25, "in"));
                    break;
                case "landscape": {
                    const tmp = this.g.length("paperheight");
                    this.g.setLength("paperheight", this.g.length("paperwidth"));
                    this.g.setLength("paperwidth", tmp);
                    break;
                }

                default: {
                    // check if a point size was given -> set font size
                    const value = Number.parseFloat(k);
                    if (!Number.isNaN(value) && k.endsWith("pt") && String(value) === k.substring(0, k.length - 2)) {
                        size = value;
                    }
                    break;
                }
            }
        });

        //// tables
        this.g.setLength("tabcolsep", new Length(this.g, 6, "pt"));
        this.g.setLength("arrayrulewidth", new Length(this.g, 0.4, "pt"));
        this.g.setLength("doublerulesep", new Length(this.g, 2, "pt"));

        //// size option: size10.clo, size11.clo, size12.clo, or size10.clo scaled
        this.g.sizeOption = sizeOption(size);
        const clo = this.g.sizeOption;

        this.g.setLength("parindent", pt(clo.parindent));
        this.g.setLength("smallskipamount", pt(clo.smallskipamount));
        this.g.setLength("medskipamount", pt(clo.medskipamount));
        this.g.setLength("bigskipamount", pt(clo.bigskipamount));

        // \leftmargini etc. and \labelsep, in em of \normalsize
        for (const [ name, value ] of classLengths(clo))
            this.g.setLength(name, pt(value));

        // the size options end with \@listi, and the classes set \labelwidth
        this.g.setLength("leftmargin", this.g.length("leftmargini"));
        this.g.setLength("labelwidth", this.g.length("leftmargini").sub(this.g.length("labelsep")));
        this.g.setLength("topsep", pt(clo.lists[0].topsep));
        this.g.setLength("parsep", pt(clo.lists[0].parsep));
        this.g.setLength("itemsep", pt(clo.lists[0].itemsep));

        //// textwidth
        const maxTextwidth = pt(clo.textwidth);
        const inch = len(1, "in");

        let textwidth = this.g.length("paperwidth").sub(inch.mul(2));
        if (textwidth.cmp(maxTextwidth) > 0)
            textwidth = maxTextwidth;

        this.g.setLength("textwidth", textwidth);

        // \columnsep, \columnseprule
        for (const [ name, value ] of Object.entries(fixedLengths))
            this.g.setLength(name, pt(value));

        //// margins
        this.g.setLength("marginparsep", pt(clo.marginparsep));
        this.g.setLength("marginparpush", pt(clo.marginparpush));

        // in px
        const margins = this.g.length("paperwidth").sub(this.g.length("textwidth"));

        const oddsidemargin = margins.mul(0.5).sub(inch);
        this.g.setLength("oddsidemargin", oddsidemargin);

        let marginparwidth = margins.mul(0.5).sub(this.g.length("marginparsep")).sub(inch.mul(0.8));
        if (marginparwidth.cmp(inch.mul(2)) > 0)
            marginparwidth = inch.mul(2);
        this.g.setLength("marginparwidth", marginparwidth);

        // \evensidemargin = \paperwidth - 2in - \textwidth - \oddsidemargin
        // \@settopoint\evensidemargin
    }

    contentsname() { return [ "Contents" ]; }
    listfigurename() { return [ "List of Figures" ]; }
    listtablename() { return [ "List of Tables" ]; }

    partname() { return [ "Part" ]; }

    figurename() { return [ "Figure" ]; }
    tablename() { return [ "Table" ]; }

    appendixname() { return [ "Appendix" ]; }
    indexname() { return [ "Index" ]; }


    ////////////////
    // sectioning //
    ////////////////

    /**
     * \@startsection: called twice by each sectioning macro. First before its arguments are parsed
     * (toc and ttl are undefined), to step the counter and set \@currentlabel, so that a \label in the
     * title already refers to the new section; then with the arguments, to create the heading.
     *
     * @param sec the sectioning level/counter
     * @param level the numeric level, compared to secnumdepth
     * @param star true if the section should not be numbered
     * @param toc the title for the table of contents
     * @param ttl the title
     */
    protected _startsection(sec: SectionKind, level: number, star: boolean, toc?: unknown, ttl?: unknown): unknown
    {
        const numbered = !star && this.g.counter("secnumdepth") >= level;

        // call before the arguments are parsed to refstep the counter if numbered
        if (toc == null && ttl == null) {
            if (numbered) {
                this.g.stepCounter(sec);
                this.g.refCounter(sec, "sec-" + this.g.nextId());
            }
            return undefined;
        }

        if (!numbered)
            return this.g.create(Elements[sec], ttl);

        const el = this.g.create(Elements[sec], this._numberedHeading(sec, ttl));

        // the heading is the target of a \ref to this section
        this.g.setId(el, this.g.currentLabel().id);

        // entry in the TOC required?
        // if (!star && this.g.counter("tocdepth"))
        //     TODO

        return el;
    }

    // the content of a numbered heading (in LaTeX: \@seccntformat)
    protected _numberedHeading(sec: SectionKind, ttl: unknown): unknown[]
    {
        return [ ...this.g.macro("the" + sec), this.g.createText(this.g.symbol("quad")), ttl ];
    }

    // the heading of \tableofcontents and the like: an unnumbered section, or a chapter if the class has them
    protected _unnumberedHeading(ttl: unknown): unknown[]
    {
        return this.section(true, undefined, ttl);
    }

    @Macro("V")
    @Args("s", "X", "o?", "g")
    part(s: any, toc: any, ttl: any)
    {
        return [ this._startsection("part", 0, s, toc, ttl) ];
    }

    @Macro("V")
    @Args("s", "X", "o?", "g")
    section(s: any, toc: any, ttl: any)
    {
        return [ this._startsection("section", 1, s, toc, ttl) ];
    }

    @Macro("V")
    @Args("s", "X", "o?", "g")
    subsection(s: any, toc: any, ttl: any)
    {
        return [ this._startsection("subsection", 2, s, toc, ttl) ];
    }

    @Macro("V")
    @Args("s", "X", "o?", "g")
    subsubsection(s: any, toc: any, ttl: any)
    {
        return [ this._startsection("subsubsection", 3, s, toc, ttl) ];
    }

    @Macro("V")
    @Args("s", "X", "o?", "g")
    paragraph(s: any, toc: any, ttl: any)
    {
        return [ this._startsection("paragraph", 4, s, toc, ttl) ];
    }

    @Macro("V")
    @Args("s", "X", "o?", "g")
    subparagraph(s: any, toc: any, ttl: any)
    {
        return [ this._startsection("subparagraph", 5, s, toc, ttl) ];
    }


    thepart()           { return [ this.g.Roman(this.g.counter("part")) ];      }
    thesection()        { return [ this.g.arabic(this.g.counter("section")) ];  }
    thesubsection()     { return [ ...this.thesection(),        ".", this.g.arabic(this.g.counter("subsection")) ];    }
    thesubsubsection()  { return [ ...this.thesubsection(),     ".", this.g.arabic(this.g.counter("subsubsection")) ]; }
    theparagraph()      { return [ ...this.thesubsubsection(),  ".", this.g.arabic(this.g.counter("paragraph")) ];     }
    thesubparagraph()   { return [ ...this.theparagraph(),      ".", this.g.arabic(this.g.counter("subparagraph")) ];  }


    // title

    @Macro("V")
    maketitle()
    {
        this.g.makeDocumentTitle();

        const title = this.g.create(Elements.title, this.g._title);
        const author = this.g.create(Elements.author, this.g._author);

        const dateVal = this.g._date ? this.g._date : this.g.macro("today");
        const date = this.g.create(Elements.date, dateVal);

        const maketitle = this.g.create(Elements.list, [
            this.g.createVSpace(new Length(this.g, 2, "em")),
            title,
            this.g.createVSpace(new Length(this.g, 1.5, "em")),
            author,
            this.g.createVSpace(new Length(this.g, 1, "em")),
            date,
            this.g.createVSpace(new Length(this.g, 1.5, "em"))
        ], "center");

        // the footnotes of \thanks, then reset footnote back to 0
        this.g.makeThanks();
        this.g.setCounter("footnote", 0);

        // reset - maketitle can only be used once
        this.g._title = null;
        this.g._author = null;
        this.g._date = null;

        return [ maketitle ];
    }


    // toc

    @Macro("V")
    tableofcontents()
    {
        // TODO: the table of contents itself is not implemented yet
        return this._unnumberedHeading(this.g.macro("contentsname"));
    }


    // abstract

    @Macro("V")
    abstract()
    {
        // onecolumn, no titlepage
        this.g.setFontSize("small");

        // TODO: use center env directly instead...
        this.g.enterGroup(true);    // an environment's group must copy the attributes
        this.g.setFontWeight("bf");
        const head = this.g.create(Elements.list, this.g.macro("abstractname"), "center");
        this.g.exitGroup();

        return [ head, ...this.g.macro("quotation", [], false) ];
    }

    endabstract(): void
    {
        this.g.macro("endquotation");
    }


    // floats

    /**
     * The floats that are not ended yet, innermost last: their type (the counter, figure or table), and their
     * captions, each with its content and its id.
     *
     * A float does not float in HTML: it is placed where it is in the source, so its placement is ignored.
     */
    protected readonly _floats: { type: string, captions: Map<unknown, { content: unknown[], id: string }> }[] = [];

    // figure* and table* span both columns in LaTeX; here, they are the same as figure and table

    @Macro("V")
    @Args("s", "o?")
    figure(_star: boolean, _placement?: unknown)    { this._startfloat("figure"); }
    endfigure()                                     { this._endfloat(); }

    @Macro("V")
    @Args("s", "o?")
    table(_star: boolean, _placement?: unknown)     { this._startfloat("table"); }
    endtable()                                      { this._endfloat(); }

    protected _startfloat(type: string): void
    {
        const float = { type, captions: new Map<unknown, { content: unknown[], id: string }>() };
        this._floats.push(float);

        // the float is a list with one item, which gets its content when it ends: the captions may need to be changed
        this.g.beginList(
            () => content => this._placeCaptions(float.captions, content),
            items => [ this.g.create(Elements.float, items, type) ]
        );
        this.g.item(null);
    }

    protected _endfloat(): void
    {
        this._floats.pop();

        // the float is not part of the text around it
        this.g.continue();
    }

    // a float can only have one caption in HTML (<figcaption>), its first or last child: the others become blocks
    private _placeCaptions(captions: Map<unknown, { content: unknown[], id: string }>, content: unknown[]): unknown[]
    {
        let first = true;

        return content.map((node, i) => {
            const caption = captions.get(node);
            if (!caption)
                return node;

            if (first && (i === 0 || i === content.length - 1)) {
                first = false;
                return node;
            }

            const block = this.g.create(Elements.block, caption.content, "caption");
            this.g.setId(block, caption.id);
            return block;
        });
    }


    /**
     * \caption[short]{text}: "Figure 1: text", numbered with the counter of the float. Like a section, it is called
     * first before its arguments are parsed, to step the counter and set \@currentlabel, so that a \label in the text
     * refers to it. The short version is for the list of figures, which is not implemented yet.
     */
    @Macro("V")
    @Args("X", "o?", "g")
    caption(...args: [] | [short: unknown, text: unknown])
    {
        const float = this._floats.at(-1);
        if (!float)
            this.g.error("\\caption outside of a float");

        const type = float.type;

        // an empty text is undefined as well
        if (args.length === 0) {
            this.g.stepCounter(type);
            this.g.refCounter(type, type + "-" + this.g.nextId());
            return;
        }

        const content = [
            ...this.g.macro(type + "name"),
            this.g.createText(this.g.symbol("nobreakspace")),
            ...this.g.macro("the" + type),
            this.g.createText(":"),
            this.g.createText(this.g.symbol("space")),
            args[1]
        ];

        const id = this.g.currentLabel().id;
        const el = this.g.create(Elements.caption, content, "caption");
        this.g.setId(el, id);

        float.captions.set(el, { content, id });
        return [ el ];
    }

    @Macro("V")
    listoffigures()
    {
        // TODO: the list itself is not implemented yet
        return this._unnumberedHeading(this.g.macro("listfigurename"));
    }

    @Macro("V")
    listoftables()
    {
        // TODO: the list itself is not implemented yet
        return this._unnumberedHeading(this.g.macro("listtablename"));
    }
}
