// The lengths of the LaTeX kernel (latex.ltx) and their initial values in TeX points (1 pt == 1/72.27in), without
// stretch and shrink; 0 for those that only the document class sets.
//
// lib/size-css.mjs loads this module in Node (through documentclasses/size.ts) to generate the stylesheets, so it
// must not import anything.

export const kernelLengths = {
    // page layout
    paperheight:        0,
    paperwidth:         0,

    oddsidemargin:      0,
    evensidemargin:     0,
    topmargin:          0,
    headheight:         0,
    headsep:            0,
    footskip:           0,

    textheight:         0,
    textwidth:          0,

    marginparwidth:     0,
    marginparsep:       0,
    marginparpush:      0,

    columnwidth:        0,
    columnsep:          0,
    columnseprule:      0,

    linewidth:          0,

    // glue: \fill stretches in LaTeX, here it is a length of 0
    fill:               0,

    // paragraphs and vertical space
    parindent:          0,
    baselineskip:       0,
    parskip:            0,          // ltplain.dtx: 0pt plus 1pt

    smallskipamount:    0,
    medskipamount:      0,
    bigskipamount:      0,

    // lists
    leftmargin:         0,
    rightmargin:        0,
    listparindent:      0,
    itemindent:         0,
    labelwidth:         0,
    labelsep:           0,

    leftmargini:        0,
    leftmarginii:       0,
    leftmarginiii:      0,
    leftmarginiv:       0,
    leftmarginv:        0,
    leftmarginvi:       0,

    topsep:             0,
    partopsep:          0,
    itemsep:            0,
    parsep:             0,

    // boxes
    fboxrule:           0.4,        // ltboxes.dtx
    fboxsep:            3,          // ltboxes.dtx

    // tabbing, tabular and array
    tabbingsep:         0,
    arraycolsep:        0,
    tabcolsep:          0,
    arrayrulewidth:     0,
    doublerulesep:      0,

    // footnotes and floats
    footnotesep:        0,
    floatsep:           0,
    textfloatsep:       0,
    intextsep:          0,
    dblfloatsep:        0,
    dbltextfloatsep:    0,

    // picture
    unitlength:         1,
    "@wholewidth":      0.4,        // ltpictur.dtx
    "@arrowlength":     8           // pspicture
}

// the kernel lengths that the stylesheets use with their initial values (the others that they use are set by the
// document class): they are part of the generated css/size10.css etc.
export const cssKernelLengths = [
    "parskip",
    "fboxsep",
    "fboxrule"
] as const
