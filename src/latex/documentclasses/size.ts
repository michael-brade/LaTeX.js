// The lengths and font sizes that depend on the size option of the standard document classes (10pt, 11pt, 12pt).
//
// LaTeX defines them in size10.clo, size11.clo and size12.clo (book.cls uses bk10.clo, bk11.clo and bk12.clo,
// which only differ in the page geometry). size10.ts, size11.ts and size12.ts hold their values; other sizes are
// size10.clo scaled.
//
// All lengths are in TeX points (1/72.27in), without stretch and shrink.

import { size10 } from "./size10.ts"
import { size11 } from "./size11.ts"
import { size12 } from "./size12.ts"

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
