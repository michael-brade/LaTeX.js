import type { SizeOption } from "./size.ts";


// size12.clo (and bk12.clo)
export const size12: SizeOption = {
    fontSizes: {
        tiny:           6,
        scriptsize:     8,
        footnotesize:   10,
        small:          10.95,
        normalsize:     12,
        large:          14.4,
        Large:          17.28,
        LARGE:          20.74,
        huge:           24.88,
        Huge:           24.88       // \let\Huge=\huge
    },

    parindent: 18,          // 1.5em

    smallskipamount: 3,
    medskipamount: 6,
    bigskipamount: 12,

    lists: [
        { topsep: 10,  parsep: 5,   itemsep: 5 },
        { topsep: 5,   parsep: 2.5, itemsep: 2.5 },
        { topsep: 2.5, parsep: 0,   itemsep: 2.5 }
    ],

    listiSmall:         { topsep: 9, parsep: 4.5, itemsep: 4.5 },
    listiFootnotesize:  { topsep: 6, parsep: 3,   itemsep: 3   },

    textwidth: 390,

    marginparsep: 10,
    marginparsepBook: 7,
    marginparpush: 7
};
