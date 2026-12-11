// The lengths and font sizes that depend on the size option of the standard document classes (10pt, 11pt, 12pt).
//
// LaTeX defines them in size10.clo, size11.clo and size12.clo (book.cls uses bk10.clo, bk11.clo and bk12.clo, which
// only differ in the page geometry). size10.ts, size11.ts and size12.ts hold their values; other sizes are size10.clo
// scaled.
//
// lib/size-css.mjs generates css/size10.css, css/size11.css and css/size12.css from these values in plain Node,
// together with the lengths of the kernel and the classes that the stylesheets use, so test that lib/size-css.mjs still
// runs when adding imports (Node doesn't understand some TypeScript or decorators, for instance).
//
// The HtmlGenerator links one of these stylesheets and writes the values that differ from it to the DOM.
//
// All lengths are in TeX points (1/72.27in), without stretch and shrink.

import { size10 } from "./size10.ts"
import { size11 } from "./size11.ts"
import { size12 } from "./size12.ts"
import { kernelLengths, cssKernelLengths } from "../lengths.ts"

// LaTeX standard class font sizes
const clsFontSizes = [
    "tiny",
    "scriptsize",
    "footnotesize",
    "small",
    "normalsize",
    "large",
    "Large",
    "LARGE",
    "huge",
    "Huge"
] as const

export type FontSize = (typeof clsFontSizes)[number];
export const fontSizes = new Set<string>(clsFontSizes);


// the vertical spacing of a list: \topsep, \parsep, \itemsep
export interface ListSpacing
{
    topsep: number
    parsep: number
    itemsep: number
}

// all lengths declared by a size1x.clo in LaTeX's standard classes
export interface SizeOption
{
    // \@setfontsize of \normalsize, \small, etc.
    fontSizes: Record<FontSize, number>

    parindent: number

    smallskipamount: number
    medskipamount: number
    bigskipamount: number

    // array of \@listi, \@listii, \@listiii;
    // \@listiv to \@listvi only set the margins
    lists: [ ListSpacing, ListSpacing, ListSpacing ]

    // \@listi as redefined by \small and \footnotesize
    listiSmall: ListSpacing
    listiFootnotesize: ListSpacing

    // LaTeX sets \textwidth to this or \paperwidth - 2in, whichever is smaller
    textwidth: number

    marginparsep: number
    marginparsepBook: number    // bk10.clo etc.
    marginparpush: number
}


// the lengths of the standard classes that don't depend on the size option
export const fixedLengths = {
    columnsep: 10,          // article.cls
    columnseprule: 0        // article.cls
}


// article.cls, report.cls and book.cls define these in em of \normalsize (one column)
const em = {
    leftmargini: 2.5,
    leftmarginii: 2.2,
    leftmarginiii: 1.87,
    leftmarginiv: 1.7,
    leftmarginv: 1,
    leftmarginvi: 1,
    labelsep: 0.5
}


export const standardSizes = {
    10: size10,
    11: size11,
    12: size12
}


// the size option of the documentclass option <pt>pt: exact for 10pt, 11pt and 12pt, otherwise 10pt scaled
export function sizeOption(pt: number): SizeOption
{
    if (pt === 10 || pt === 11 || pt === 12)
        return standardSizes[pt];

    return scale(size10, pt / 10);
}


// the standard size the stylesheet of which (css/size<standardSize>.css) has the defaults for a size option:
// its own, or 10pt if it is scaled
export function standardSize(size: SizeOption): 10 | 11 | 12
{
    switch (size.fontSizes.normalsize) {
        case size11.fontSizes.normalsize:
            return 11;
        case size12.fontSizes.normalsize:
            return 12;
        default:
            return 10;
    }
}


// multiply all lengths and font sizes of a size option by factor
function scale(size: SizeOption, factor: number): SizeOption
{
    const fontSizes = Object.fromEntries(Object.entries(size.fontSizes).map(([ name, pt ]) => [ name, pt * factor ]));
    const list = (l: ListSpacing): ListSpacing => ({
        topsep: l.topsep * factor,
        parsep: l.parsep * factor,
        itemsep: l.itemsep * factor
    });

    return {
        fontSizes: fontSizes as Record<FontSize, number>,
        parindent: size.parindent * factor,
        smallskipamount: size.smallskipamount * factor,
        medskipamount: size.medskipamount * factor,
        bigskipamount: size.bigskipamount * factor,
        lists: [ list(size.lists[0]), list(size.lists[1]), list(size.lists[2]) ],
        listiSmall: list(size.listiSmall),
        listiFootnotesize: list(size.listiFootnotesize),
        textwidth: size.textwidth * factor,
        marginparsep: size.marginparsep * factor,
        marginparsepBook: size.marginparsepBook * factor,
        marginparpush: size.marginparpush * factor
    };
}


// the vertical spacing of a list at depth 1 to 6 that starts in the given font size: \@listi (which \small and
// \footnotesize redefine), \@listii, \@listiii; undefined for deeper lists: \@listiv to \@listvi keep the spacing of
// the list around them
export function listSpacing(size: SizeOption, depth: number, fontSize?: string): ListSpacing | undefined
{
    switch (depth) {
        case 1:
            if (fontSize === "small")
                return size.listiSmall;
            if (fontSize === "footnotesize")
                return size.listiFootnotesize;
            return size.lists[0];
        case 2:
            return size.lists[1];
        case 3:
            return size.lists[2];
        default:
            return undefined;
    }
}


// the lengths in em of \normalsize that the document classes define, in pt
export function classLengths(size: SizeOption): Map<string, number>
{
    const normalsize = size.fontSizes.normalsize;
    return new Map(Object.entries(em).map(([ name, factor ]) => [ name, factor * normalsize ]));
}


// the CSS custom properties (without the leading --) of the stylesheet of a size option and their values in pt: those
// of the size option, and the lengths of the kernel and the classes that don't depend on it; the names of LaTeX
// lengths are the same as in LaTeX so that \setlength can override them
export function cssVariables(size: SizeOption): Map<string, number>
{
    const vars = new Map<string, number>();

    // --size is \normalsize, the other font sizes are --small etc.
    for (const [ name, pt ] of Object.entries(size.fontSizes)) {
        if (name === "normalsize")
            vars.set("size", pt);
        else
            vars.set(name, pt);
    }

    vars.set("parindent", size.parindent);
    vars.set("smallskipamount", size.smallskipamount);
    vars.set("medskipamount", size.medskipamount);
    vars.set("bigskipamount", size.bigskipamount);

    for (const [ name, pt ] of classLengths(size))
        vars.set(name, pt);

    const list = (suffix: string, l: ListSpacing) => {
        vars.set("topsep" + suffix, l.topsep);
        vars.set("parsep" + suffix, l.parsep);
        vars.set("itemsep" + suffix, l.itemsep);
    };

    list("i", size.lists[0]);
    list("ii", size.lists[1]);
    list("iii", size.lists[2]);
    list("i-small", size.listiSmall);
    list("i-footnotesize", size.listiFootnotesize);

    for (const [ name, pt ] of Object.entries(fixedLengths))
        vars.set(name, pt);

    for (const name of cssKernelLengths)
        vars.set(name, kernelLengths[name]);

    return vars;
}
