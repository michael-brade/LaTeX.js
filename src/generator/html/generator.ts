import { Generator, Elements, isListElementKind, isElementKind, type ElementKind } from '../generator.ts'
import { HtmlElements, HtmlFactories, BlockContainers, isBlockLevel, containsBlock, createTag, appendChildren,
         type HtmlElementFactory } from './elements.ts'

import { createTable } from './table.ts'
import type { Table } from '../tables.ts'

import type { HtmlOptions, Hyphenator } from '../../options.ts'
import type { CurrentLabel } from '../references.ts'
import type { MarginPar } from '../floats.ts'

import { SVG } from '@svgdotjs/svg.js'
import katex from 'katex'

// only English is bundled; other languages are passed in as a function via the "hyphenate" option
import { hyphenateSync as hyphenateEn } from "hyphen/en"

import { Length, type Vector, type RGB } from '../../types.ts'
import { fontSizes, standardSizes, standardSize, cssVariables, listSpacing } from '../../latex/documentclasses/size.ts'



// the lengths that a table uses, with their default values (in pt) in base.css
const tableLengths: [string, number][] = [
    ["tabcolsep", 6],
    ["arrayrulewidth", 0.4],
    ["doublerulesep", 2]
];


// a color in CSS
function cssColor(color: RGB): string
{
    return "rgb(" + color.map(c => Math.round(c * 255)).join(", ") + ")";
}




export class HtmlGenerator extends Generator<Node>
{
    #dom = document.createDocumentFragment()
    #h?: Hyphenator

    // in this class _options is extended
    declare _options: HtmlOptions;

    // narrow marginPars to Node
    declare marginPars: MarginPar<Node>[];

    /**
     * @internal
     * svg.js, used by the picture macros, is not part of the published types
     */
    SVG = SVG

    // CTOR
    // all options are optional here: missing ones get their defaults
    constructor(options?: Partial<HtmlOptions>)
    {
        const finalizedOptions: HtmlOptions = Object.assign({
            documentClass: "article",
            styles: [],
            hyphenate: true,
            precision: 3
        }, options);

        // super() must be called before using `this` properties
        super(finalizedOptions);

        const { hyphenate } = finalizedOptions
        if (typeof hyphenate === "function")
            this.#h = hyphenate
        else if (hyphenate)
            this.#h = hyphenateEn

        this.reset();
    }

    override reset(): void
    {
        super.reset();
        this.#dom = document.createDocumentFragment();
    }

    override get options(): HtmlOptions
    {
        return this._options;
    }

    // plain text content of a node, e.g. for the document title
    override plainText(node: Node): string
    {
        return node?.textContent ?? "";
    }


   /// get the result

    /**
     * @return the HTMLDocument for use as a standalone webpage
     * @param baseURL the base URL to use to build an absolute URL
     */
    htmlDocument(baseURL?: string): HTMLDocument
    {
        const doc = document.implementation.createHTMLDocument(this.documentTitle);

        /// head

        const charset = createTag("meta");
        charset.setAttribute("charset", "UTF-8");
        doc.head.appendChild(charset);

        if (!baseURL) {
            // when used in a browser context, always insert all assets with absolute URLs;
            // this is also useful when using a Blob in iframe.src (see also #12)
            baseURL = window.location?.href;
        }

        if (baseURL) {
            const base = createTag("base"); // TODO: is the base element still needed??
            base.href = baseURL; // TODO: not in svgdom
            doc.head.appendChild(base);


            doc.head.appendChild(this.stylesAndScripts(baseURL));
        } else {
            doc.head.appendChild(this.stylesAndScripts());
        }

        /// body

        doc.body.appendChild(this.domFragment());
        this.applyLengthsAndGeometryToDom(doc.documentElement);

        return doc;
    }

    /**
     * @return a DocumentFragment consisting of stylesheets and scripts
     */
    stylesAndScripts(baseURL?: string): DocumentFragment
    {
        const el = document.createDocumentFragment();

        const createStyleSheet = (url: string) => {
            const link = createTag("link");
            link.type = "text/css";
            link.rel = "stylesheet";
            link.href = url;
            return link;
        };

        const createScript = (url: string) => {
            const script = createTag("script");
            script.src = url;
            return script;
        };

        // all URLs are absolute if a base URL is given, otherwise relative
        const url = (u: string) => baseURL ? new URL(u, baseURL).toString() : u;

        el.appendChild(createStyleSheet(url("css/katex.css")));

        // the font sizes and lengths of the size option (10pt, 11pt, 12pt)
        // when using a non-standard size, 10pt is used as base
        el.appendChild(createStyleSheet(url(`css/size${standardSize(this.sizeOption)}.css`)));

        // the stylesheets of the documentclass and the packages
        for (const style of this.macroManager.stylesheets())
            el.appendChild(createStyleSheet(url(style)));

        for (const style of this.options.styles)
            el.appendChild(createStyleSheet(url(style)));

        el.appendChild(createScript(url("js/base.js")));

        return el;
    }


    /**
     * @return DocumentFragment, the full page without stylesheets or scripts
     */
    domFragment(): DocumentFragment
    {
        // TODO: post-process this.#dom here:
        //   - merge same nodes
        //   - implement \unskip as processing instruction and do it here

        const f = document.createDocumentFragment();

        // text body, with the footnotes at its end
        f.append(this.create(Elements.block, [
            this.#dom,
            this.#footnotes()
        ], "body"));


        if (this.marginPars && this.marginPars.length) {
            const marginPars = this.marginPars.map(mp => {
                const el = this.create(Elements.block, [
                    this.create(Elements.inline, null, "mpbaseline"),
                    mp.content
                ])
                el.id = `marginpar-${mp.id.toString()}`
                return el
            });

            // marginpar on the right - TODO: is there any configuration possible to select which margin?
            // HtmlFactories.marginPar("margin-left")
            f.append(this.createElement(HtmlFactories.marginPars("margin-right"), marginPars));
        }

        return f;
    }


    // the list of the footnotes; each begins with its mark, which links back to the mark in the text
    #footnotes(): HTMLElement | null
    {
        if (!this.footnotes.length)
            return null;

        const footnotes = this.footnotes.map(fn => {
            let mark = this.createElement("sup", (fn.mark as Node | undefined)?.cloneNode(true));

            if (fn.backlink) {
                mark = this.createLink("#fnref-" + fn.id, mark);
                mark.setAttribute("role", "doc-backlink");
            }

            const el = this.create(Elements.block, [ mark, fn.content as Node ], "footnote");
            el.id = "fn-" + fn.id;
            return el;
        });

        const el = this.createElement(HtmlFactories.footnotes, footnotes);
        el.setAttribute("role", "doc-endnotes");
        return el;
    }


    /* write the TeX lengths and page geometry to the DOM */
    applyLengthsAndGeometryToDom(el: HTMLElement): void
    {
        // the font sizes and lengths that differ from the stylesheet of the size option (css/size10.css etc.),
        // or those of the size option for other sizes than 10pt, 11pt and 12pt,
        // and the lengths set with \setlength in the preamble
        const defaults = cssVariables(standardSizes[standardSize(this.sizeOption)]);

        for (const [ name, pt ] of cssVariables(this.sizeOption)) {
            const value = this.hasLength(name) ? this.length(name) : new Length(this, pt, "pt");
            if (!value.eq(new Length(this, defaults.get(name)!, "pt")))
                el.style.setProperty("--" + name, value.value);
        }

        ///// calculate page geometry
        //
        // set body's and margins' width to percentage of viewport (= paperwidth)
        //
        // we cannot distinguish between even/oddsidemargin - currently, only oddsidemargin is used
        //
        // textwidth percent  = textwidth px/paperwidth px
        // marginleftwidth  % = (oddsidemargin px + toPx(1in))/paperwidth px
        // marginrightwidth % = 100% - (textwidth + marginleftwidth), if there is no room left, the margin is 0% width

        // do this if a static, non-responsive page is desired (TODO: make configurable!)
        //el.style.setProperty('--paperwidth', this.length('paperwidth').value)

        const twp = 100 * this.length('textwidth').ratio(this.length('paperwidth'));
        const mlwp = 100 * this.length('oddsidemargin').add(new Length(this, 1, "in")).ratio(this.length('paperwidth'));
        const mrwp = Math.max(100 - twp - mlwp, 0);

        el.style.setProperty('--textwidth', this.round(twp) + "%");
        el.style.setProperty('--marginleftwidth', this.round(mlwp) + "%");
        el.style.setProperty('--marginrightwidth', this.round(mrwp) + "%");

        if (mrwp > 0) {
            // marginparwidth percentage relative to parent, which is marginrightwidth!
            const mpwp = 100 * 100 * this.length('marginparwidth').ratio(this.length('paperwidth')) / mrwp;
            el.style.setProperty('--marginparwidth', this.round(mpwp) + "%");
        } else {
            el.style.setProperty('--marginparwidth', "0px");
        }

        // set the rest of the lengths
        el.style.setProperty('--marginparsep', this.length('marginparsep').value);
        el.style.setProperty('--marginparpush', this.length('marginparpush').value);
    }


    ////// document creation

    // TODO fs is paragraphs array
    override createDocument(fs: any): void
    {
        if (this.#dom)
            appendChildren(this.#dom, fs);
    }

    ////// element creation

    // create an element of the given generic kind
    override create(kind: ElementKind, children?: Node | null | (Node | null)[], classes: string = "",
                    lengths?: ReadonlyMap<string, Length>): HTMLElement
    {
        // callers in untyped code (grammar, JavaScript macro classes) are not checked at compile time
        if (!isElementKind(kind))
            this.error(`unknown element kind: ${String(kind)}`);

        // like in LaTeX, the font size at the end of a paragraph determines the line spacing of the
        // whole paragraph -> put that font size on the paragraph so that this will be the paragraph's
        // line spacing
        //
        // the vertical spacing of a list depends on the font size at its start (\small and \footnotesize
        // redefine \@listi)
        const size = this.fontSize();
        if (size && (kind === Elements.par || isListElementKind(kind)))
            classes = size + " " + classes;

        const el = this.createElement(HtmlElements[kind], children, classes);

        if (size && kind === Elements.par)
            this.#keepOuterFontSize(el, size);

        this.#applyLengths(el, kind, size, lengths);

        return el;
    }

    override useLengths(node: Node, names: readonly string[]): void
    {
        this.#setLengths(node as HTMLElement, this.changedLengths(names));
    }

    // the lengths used by the element that differ from the stylesheets, see Generator.create()
    #applyLengths(el: HTMLElement, kind: ElementKind, size: string | undefined, lengths?: ReadonlyMap<string, Length>): void
    {
        const list = this.listStart();
        const changed = (names: string[]) => this.changedLengths(names, lengths);

        // \itemsep is set at the start of the list (by \@listi etc.) and can be changed before each \item
        const itemsep = () => {
            const value = lengths?.get("itemsep");
            if (list && value && !value.eq(list.lengths.get("itemsep")!))
                return new Map([ [ "itemsep", value ] ]);
            return undefined;
        };

        switch (kind) {
            case Elements.par:
                this.#setLengths(el, changed([ "parindent", "parskip" ]));
                break;

            case Elements.listitem:
                this.#setLengths(el, changed([ "labelsep" ]));
                this.#setLengths(el, itemsep());
                break;

            case Elements.term:
                this.#setLengths(el, itemsep());
                break;

            case Elements.description:
                this.#setLengths(el, changed([ "labelsep" ]));
                break;

            default:
                if (isListElementKind(kind) && list)
                    this.#setLengths(el, this.#listLengths(list.depth, list.lengths, size));
        }
    }

    // the lengths of a list at its start that differ from its stylesheet rules
    #listLengths(depth: number, lengths: ReadonlyMap<string, Length>, size: string | undefined): Map<string, Length>
    {
        // the stylesheets define --leftmargini etc., and the rules for .list select the one of their depth;
        // \parskip is added to \topsep
        const leftmargin = "leftmargin" + this.roman(depth);
        const result = this.changedLengths([ leftmargin, "parskip" ], lengths);

        // the rules for .list have the spacing of \@listi (according to the font size class) to \@listiii; a deeper
        // list keeps the spacing of the list around it, which could have been changed
        const spacing = listSpacing(this.sizeOption, Math.min(depth, 3), size)!;
        for (const name of [ "topsep", "parsep", "itemsep" ] as const) {
            const value = lengths.get(name)!;
            if (!value.eq(new Length(this, spacing[name], "pt")))
                result.set(name, value);
        }

        return result;
    }

    #setLengths(el: HTMLElement, lengths: Map<string, Length> | undefined): void
    {
        for (const [ name, length ] of lengths ?? [])
            el.style.setProperty("--" + name, length.value);
    }

    // Content that was created before a font size was set has no font size class.
    // If it is part of a paragraph that has a different size, it needs one.
    #keepOuterFontSize(par: HTMLElement, size: string): void
    {
        const outerSize = this._outerFontSize();
        if (outerSize === size)
            return;

        // the CSS classes of the LaTeX font sizes are named after the LaTeX counterparts
        const hasSize = (node: Node) => node instanceof window.Element &&
            (node.getAttribute("class") ?? "").split(" ").some(c => fontSizes.has(c));

        // walk all direct children of the paragraph
        const nodes = [...par.childNodes];
        while (nodes.length) {
            const consecutive: Node[] = [];
            // collect consecutive nodes with text but without a size;
            // nodes without text (like line breaks) don't need a size
            while (nodes.length && nodes[0].textContent && !hasSize(nodes[0]))
                consecutive.push(nodes.shift()!);

            // consecutive nodes could share one element, let #wrapNodes() decide
            if (consecutive.length) {
                const next = nodes[0] ?? null;
                for (const el of this.#wrapNodes(consecutive, outerSize))
                    par.insertBefore(el, next);
            } else {
                nodes.shift();
            }
        }
    }

    override isContainer(node: Node): boolean
    {
        return node instanceof window.Element;
    }

    override append(node: Node, content: Node[]): void
    {
        appendChildren(node, content);
    }

    // the space may be in an element with the font attributes, see addAttributes()
    override isVSpace(node: Node): boolean
    {
        const space = node.childNodes.length === 1 ? node.firstChild : node;
        return space instanceof window.Element && (space.getAttribute("class") ?? "").split(" ").includes("vspace");
    }

    override setId(node: HTMLElement, id: string): void
    {
        node.id = id;
    }

    // create an element using a tag name or an element factory
    // adds the current alignment class
    // children: a Node or an array of Nodes
    protected createElement(type: HtmlElementFactory,
                            children?: Node | null | (Node | null)[],
                            classes: string = ""): HTMLElement
    {
        let el: HTMLElement;
        if (typeof type === "function") {
            el = type();
            if (el.hasAttribute("class"))
                classes = el.getAttribute("class") + " " + classes;
        } else {
            el = document.createElement(type);
        }

        // A <p> or <span> must not contain block-level elements, however deep (e.g. a list in a \parbox, or in a cell
        // of a table). LaTeX has no such restriction, so use a custom element in this case.
        //
        // WARNING: This drops what the HtmlElementFactory made above with type(), except for its class, which is
        // copied; so a factory for a <p> or <span> must not set any other attributes or they will be lost.
        const container = BlockContainers[el.nodeName.toLowerCase()];
        if (container && [children].flat(Infinity).some(child => child instanceof window.Node && containsBlock(child)))
            el = typeof container === "function" ? container() : document.createElement(container);

        if (this.alignment())
            classes += " " + this.alignment();

        if (classes.trim())
            el.setAttribute("class", classes.replace(/\s+/g, ' ').trim());

        appendChildren(el, children);
        return el;
    }


    // create a text node that has font attributes set and allows for hyphenation
    override createText(t: string): any
    {
        if (!t) return;
        return this.addAttributes(document.createTextNode(this.#h ? this.#h(t) : t));
    }

    // create verbatim text (\verb): typewriter font, no hyphenation, and of the
    // current attributes only the size and the color
    override createVerbatim(t: string): HTMLElement
    {
        const el = this.create(Elements.verb, t ? document.createTextNode(t) : null, this.fontSize());
        this.#applyColor(el, this.color());
        return el;
    }

    // create a fragment; arguments may be Node(s) and/or arrays of Node(s)
    // returns
    //  - an empty fragment if no args were given
    //  - undefined if args contained only empty/falsy values
    override createFragment(...args: (Node|Node[])[]): DocumentFragment | Node | undefined
    {
        // flatten the arguments and drop the missing (falsy) nodes
        const children = args.flat(Infinity).filter(Boolean) as Node[];

        // only create an empty fragment if explicitely requested (no arguments given),
        // otherwise return undefined
        if (args.length > 0 && (!children || !children.length))
            return undefined;

        // don't wrap a single node
        if (children.length === 1 && children[0] && (children[0] as Node).nodeType)
            return children[0];

        const f = document.createDocumentFragment();
        appendChildren(f, children);
        return f;
    }

    override createImage(width: number, height: number, url: string): HTMLElement
    {
        return this.createElement(HtmlFactories.image(width, height, url));
    }

    override createLink(url?: string, children?: Node | Node[] | null): HTMLElement
    {
        return this.createElement(HtmlFactories.link(url), children);
    }

    override createMulticols(cols: number): HTMLElement
    {
        const el = this.createElement(HtmlFactories.multicols(cols));
        this.useLengths(el, [ "columnsep", "columnseprule" ]);
        return el;
    }

    override createColorBox(content: Node | undefined, background?: RGB, frame?: { color?: RGB }): HTMLElement
    {
        const el = this.create(Elements.inline, content, frame ? "hbox frame colorbox" : "hbox colorbox");

        if (frame?.color)
            el.style.borderColor = cssColor(frame.color);
        if (background)
            el.style.backgroundColor = cssColor(background);

        this.useLengths(el, frame ? [ "fboxsep", "fboxrule" ] : [ "fboxsep" ]);
        return el;
    }


    //// tables

    // a table is a <table> (see table.ts); here, the lengths it uses that differ from those in base.css
    override createTable(table: Table<Node>): HTMLElement
    {
        const lengths = tableLengths.flatMap(([name, pt]) => {
            const length = this.length(name);
            return length.unit !== "sp" || length.cmp(new Length(this, pt, "pt")) !== 0
                ? [ `--${name}:${length.value}` ]
                : [];
        });

        return createTable(table, lengths);
    }


    override createPicture(size: Vector, content: any, offset?: Vector): HTMLElement
    {
        // canvas
        const canvas = this.createElement(HtmlFactories.pictureCanvas, content); // TODO: this might add CSS classes... ok?

        // offset sets the coordinates of the lower left corner, so shift negatively
        if (offset)
            canvas.setAttribute("style", `left:${offset.x.mul(-1).value};bottom:${offset.y.mul(-1).value}`);

        // picture
        const pic = this.createElement(HtmlFactories.picture, canvas);
        pic.setAttribute("style", `width:${size.x.value};height:${size.y.value}`);

        return pic;
    }

    override createVSpaceSkip(skip: "smallskip"|"medskip"|"bigskip"): HTMLElement
    {
        const span = createTag("span", (this.inVmode() ? "vspace " : "vspace-inline ") + skip);
        this.useLengths(span, [ skip + "amount" ]);
        return span;
    }

    override createVSpace(length: Length): HTMLElement
    {
        return createTag("span", this.inVmode() ? "vspace" : "vspace-inline", "margin-bottom:" + length.value);
    }


    // create a linebreak with a given vspace between the lines
    override createBreakSpace(length: Length): Node
    {
        const span = createTag("span", "breakspace", "margin-bottom:" + length.value);
        // we need to add the current font in case it uses a relative length (e.g. em)
        return this.addAttributes(span);
    }

    override createHSpace(length: Length): HTMLElement
    {
        return createTag("span", "", "margin-right:" + length.value);
    }

    // return HTMLElement instead?
    override parseMath(math: string, display: boolean): Node
    {
        const f = document.createDocumentFragment();
        // KaTeX only needs appendChild() and textContent, a fragment is fine
        katex.render(math, f as unknown as HTMLElement, {
            displayMode: display,
            throwOnError: false,
            // \ensuremath in math is its argument (in text, latex.ltx has it)
            macros: { "\\ensuremath": "{#1}" }
        });

        // math doesn't have the current font attributes, except for the size and color;
        // always inline: display math lives inside a <p> and KaTeX's .katex-display span
        // has display:block itself
        const size = this.fontSize();
        if (!size && !this.color())
            return f;

        const el = this.create(Elements.inline, f, size);
        this.#applyColor(el, this.color());
        return el;
    }

    //// references

    override createAnchor(id: string): HTMLElement
    {
        return this.createElement(HtmlFactories.anchor(id));
    }

    override createReference(label?: CurrentLabel): HTMLElement
    {
        if (label)
            return this.createLink("#" + label.id, this.#cloneLabel(label));

        return this.createLink(undefined, this.createText("??"));
    }

    override fillReference(ref: HTMLElement, label: CurrentLabel): void
    {
        ref.replaceChildren(...[this.#cloneLabel(label) ?? []].flat());

        if (label.id)
            ref.setAttribute("href", "#" + label.id);
    }

    // a copy of the label's content to display; there is none if \label was used without \@currentlabel
    #cloneLabel(label: CurrentLabel): Node | undefined
    {
        return (label.label as Node | undefined)?.cloneNode(true);
    }


    //// floats

    override createMarginParRef(id: number): HTMLElement
    {
        const el = this.create(Elements.inline, null, "mpbaseline");
        el.id = "marginref-" + id;
        return el;
    }

    override createFootnoteMark(id: number, mark?: Node): HTMLElement
    {
        const el = this.createElement(HtmlFactories.link("#fn-" + id), this.createElement("sup", mark?.cloneNode(true)),
                                      "footnote-mark");
        el.id = "fnref-" + id;
        el.setAttribute("role", "doc-noteref");
        return el;
    }


    //// attributes and nodes/elements

    // add the given attribute(s) to a single element
    // (only used by \framebox)
    addAttribute(el: HTMLElement, attrs: string): void
    {
        if (el.hasAttribute("class"))
            attrs = el.getAttribute("class") + " " + attrs;

        el.setAttribute("class", attrs);
    }

    // (only used by \framebox)
    hasAttribute(el: HTMLElement, attr: string): boolean
    {
        const classAttr = el.getAttribute("class");
        if (!el.hasAttribute("class") || !classAttr)
            return false;

        const regex = new RegExp(`\\b${attr}\\b`);
        return regex.test(classAttr);
    }


    // the text attributes of the current group as CSS classes; the order of the classes is
    // the one the fixtures expect
    #inlineAttributes(): string
    {
        return [this.fontFamily(), this.fontWeight(), this.fontShape(), this.fontSize(), this.textDecoration()]
            .filter(Boolean).join(" ");
    }

    // the color (if there is one) as a style of the element
    #applyColor(el: HTMLElement, color: RGB | undefined): void
    {
        if (color)
            el.style.color = cssColor(color);
    }

    // an element of the given kind around the nodes, with the given CSS classes and color
    #wrap(kind: ElementKind, nodes: Node | Node[], classes: string, color?: RGB): HTMLElement
    {
        const el = this.create(kind, nodes, classes);
        this.#applyColor(el, color);
        return el;
    }


    /**
     * This wraps the current attribute values around the given element or array of elements.
     *
     * The element that is created and wrapped around depends on the type of element(s) to wrap.
     *  - HTML tag:
     *    * wrap it with a block element if it isBlockLevel
     *    * wrap it with an inline element otherwise
     *  - Text or SVG: wrap it with an inline element
     *  - an array or document fragment with a set of elements: wrap them according to the above
     *    but wrap a sequence of inline elements all together
     */
    override addAttributes(node: Node): Node
    override addAttributes(nodes: Node[]): Node[]
    override addAttributes(nodes: Node|Node[]): Node|Node[]
    {
        const classes = this.#inlineAttributes();
        const color = this.color();
        if (!classes && !color)
            return nodes;

        // instanceof: here we need the "window." prefix because the CLI and tests only set
        // the window global, not HTMLElement and its other members; and TypeScript doesn't
        // erase types after instanceof
        if (nodes instanceof window.HTMLElement) {
            if (isBlockLevel(nodes))
                return this.#wrap(Elements.block, nodes, classes, color);

            return this.#wrap(Elements.inline, nodes, classes, color);
        } else if (nodes instanceof window.SVGElement || nodes instanceof window.Text) {
            return this.#wrap(Elements.inline, nodes, classes, color);
        } else if (nodes instanceof window.DocumentFragment) {
            return this.createFragment(this.#wrapNodes([...nodes.childNodes], classes, color)) as Node;
        } else if (Array.isArray(nodes)) {
            return this.#wrapNodes(nodes, classes, color);
        } else {
            console.warn("addAttributes got an unknown/unsupported argument:", nodes);
        }

        return nodes;
    }

    // wrap a sequence of inline nodes in one inline element,
    // but each block on its own in a block element
    //
    // classes is a space-separated list of CSS classes
    #wrapNodes(nodes: Node[], classes: string, color?: RGB): Node[]
    {
        const result: Node[] = []
        let inlineRun: Node[] = []

        const finishRun = () => {
            if (inlineRun.length)
                result.push(this.#wrap(Elements.inline, inlineRun, classes, color))
            inlineRun.length = 0
        }

        for (const node of nodes) {
            if (node instanceof window.HTMLElement && isBlockLevel(node)) {
                finishRun()
                result.push(this.#wrap(Elements.block, node, classes, color))
            } else
                inlineRun.push(node)
        }
        finishRun()

        return result
    }

}
