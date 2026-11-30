import type { SizeOption } from "./size.ts";


// size10.clo (and bk10.clo)
export const size10: SizeOption = {
    fontSizes: {
        tiny:           5,
        scriptsize:     7,
        footnotesize:   8,
        small:          9,
        normalsize:     10,
        large:          12,
        Large:          14.4,
        LARGE:          17.28,
        huge:           20.74,
        Huge:           24.88
    },

    parindent: 15,

    smallskipamount: 3,
    medskipamount: 6,
    bigskipamount: 12,

    lists: [
        { topsep: 8, parsep: 4, itemsep: 4 },
        { topsep: 4, parsep: 2, itemsep: 2 },
        { topsep: 2, parsep: 0, itemsep: 2 }
    ],

    listiSmall:         { topsep: 4, parsep: 2, itemsep: 2 },
    listiFootnotesize:  { topsep: 3, parsep: 2, itemsep: 2 },

    textwidth: 345,

    marginparsep: 11,
    marginparsepBook: 7,
    marginparpush: 5
};
