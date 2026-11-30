import type { SizeOption } from "./size.ts";


// size11.clo (and bk11.clo)
export const size11: SizeOption = {
    fontSizes: {
        tiny:           6,
        scriptsize:     8,
        footnotesize:   9,
        small:          10,
        normalsize:     10.95,
        large:          12,
        Large:          14.4,
        LARGE:          17.28,
        huge:           20.74,
        Huge:           24.88
    },

    parindent: 17,

    smallskipamount: 3,
    medskipamount: 6,
    bigskipamount: 12,

    lists: [
        { topsep: 9,   parsep: 4.5, itemsep: 4.5 },
        { topsep: 4.5, parsep: 2,   itemsep: 2 },
        { topsep: 2,   parsep: 0,   itemsep: 2 }
    ],

    listiSmall:         { topsep: 6, parsep: 3, itemsep: 3 },
    listiFootnotesize:  { topsep: 4, parsep: 2, itemsep: 2 },

    textwidth: 360,

    marginparsep: 10,
    marginparsepBook: 7,
    marginparpush: 5
};
