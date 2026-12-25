import { Elements, type ElementKind } from "../elements.ts"


/** nodes to append: a node, nothing, or arrays of those, however deeply nested */
export type Nodes = Node | null | undefined | Nodes[]


/**
 * Create an HTML element with the given classes and style.
 */
export function createTag<Tag extends keyof HTMLElementTagNameMap>(
    tagName: Tag,
    classes?: string,
    style?: string
): HTMLElementTagNameMap[Tag]
{
    const el = document.createElement(tagName);
    if (classes)
        el.setAttribute("class", classes);
    if (style)
        el.setAttribute("style", style);

    return el;
}


/**
 * Append the nodes to the parent, in their order, skipping null and undefined.
 *
 * @returns the parent
 */
export function appendChildren<T extends Node>(parent: T, children?: Nodes): T
{
    if (Array.isArray(children)) {
        for (const child of children)
            appendChildren(parent, child);
    } else if (children) {
        parent.appendChild(children);
    }

    return parent;
}


const SafeUrlSchemes = ["http", "https", "mailto", "ftp"];

/**
 * Whether `url` may be used as the `href` of a link: a relative URL (or a #fragment), or one of the allowed schemes.
 * Browsers ignore leading whitespace and control characters, and tabs and newlines anywhere in the scheme, so they are
 * removed before the scheme is looked at. This keeps `javascript:` and `data:` URLs out of the generated HTML.
 */
export function isSafeUrl(url: string): boolean
{
    // eslint-disable-next-line no-control-regex
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url.replace(/[\x00-\x20]/g, ""));
    return !scheme || SafeUrlSchemes.includes(scheme[1].toLowerCase());
}

export function isBlockLevel(el: HTMLElement): boolean
{
    const blockRegex = /^(address|aside|blockquote|body|center|dir|div|dl|fieldset|form|h[1-6]|hr|isindex|menu|noframes|noscript|ol|p|p-latex|pre|table|ul|dd|dt|frameset|li|section|tbody|td|tfoot|th|thead|tr|html)$/i;
    return blockRegex.test(el.nodeName);
}


/**
 * Is the node a block-level element, or is one somewhere in it?
 */
export function containsBlock(node: Node): boolean
{
    if (node instanceof window.Element && isBlockLevel(node as HTMLElement))
        return true;

    return Array.from(node.childNodes ?? []).some(containsBlock);
}


/**
 * The custom elements that take the place of the elements in which HTML doesn't allow block-level elements, if they
 * contain some.
 */
export const BlockContainers: Record<string, HtmlElementFactory | undefined> = {
    p       : () => {
                const el = document.createElement("p-latex");
                el.setAttribute("role", "paragraph");
                return el;
            },

    span    : "span-latex",
}


/**
 * The HtmlElementFactory type is needed for typing `HtmlElements`.
 * a tag name, or a factory creating the (empty) element
 */
export type HtmlElementFactory = string | (() => HTMLElement)


/**
 * The mapping of the generic element kinds to HTML: a tag name or an element factory.
 * Every ElementKind has to be mapped, checked by `satisfies`.
 */
export const HtmlElements = {
    // generic elements

    [Elements.inline]           : "span",
    [Elements.block]            : "div",


    // sectioning

    [Elements.part]             : "part",
    [Elements.chapter]          : "h1",
    [Elements.section]          : "h2",
    [Elements.subsection]       : "h3",
    [Elements.subsubsection]    : "h4",
    [Elements.paragraph]        : "h5",
    [Elements.subparagraph]     : "h6",


    // paragraphs

    [Elements.linebreak]        : "br",
    [Elements.par]  : "p",


    // lists

    [Elements.listitem]         : "li",
    [Elements.term]             : "dt",
    [Elements.description]      : "dd",


    // misc

    [Elements.verbatim]         : "pre",
    [Elements.verb]             : () => createTag("code", "tt"),


    // typographic elements

    [Elements.titlepage]        : () => createTag("div", "titlepage"),
    [Elements.title]            : () => createTag("div", "title"),
    [Elements.author]           : () => createTag("div", "author"),
    [Elements.date]             : () => createTag("div", "date"),

    [Elements.abstract]         : () => createTag("div", "abstract"),


    [Elements.list]             : () => createTag("div", "list"),

    [Elements.unorderedList]    : () => createTag("ul", "list"),
    [Elements.orderedList]      : () => createTag("ol", "list"),
    [Elements.descriptionList]  : () => createTag("dl", "list"),

    [Elements.itemlabel]        : () => createTag("span", "itemlabel"),

    [Elements.quote]            : () => createTag("div", "list quote"),
    [Elements.quotation]        : () => createTag("div", "list quotation"),
    [Elements.verse]            : () => createTag("div", "list verse"),
} satisfies Record<ElementKind, HtmlElementFactory>


/**
 * HTML element factories that need arguments or are only used internally by the HtmlGenerator;
 * these are not part of the generic ElementKinds, the Generator offers dedicated create*() methods.
 */
export const HtmlFactories = {
    multicols       : (c: number) => () => {
                        const el = createTag("div", "multicols");
                        el.setAttribute("style", "column-count:" + c);
                        return el;
                    },

    anchor          : (id: string) => () => {
                        const el = createTag("a");
                        el.id = id;
                        return el;
                    },

    link            : (url?: string) => () => {
                        const el = createTag("a");
                        if (url && isSafeUrl(url))
                            el.setAttribute("href", url);

                        return el;
                    },

    image           : (width: number, height: number, url: string) => () => {
                        const el = createTag("img");
                        el.src = url;
                        el.height = height;
                        el.width = width;
                        return el;
                    },

    marginPars      : (margin: string) => () => createTag("aside", margin + " marginpar"),

    footnotes       : () => createTag("section", "footnotes footnotesize"),

    picture         : () => createTag("span", "picture"),
    pictureCanvas   : () => createTag("span", "picture-canvas"),
} satisfies Record<string, HtmlElementFactory | ((...args: any[]) => HtmlElementFactory)>
