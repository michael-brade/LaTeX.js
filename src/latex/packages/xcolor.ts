import type { Generator } from '../../generator/generator.ts';
import { Macro, Args } from '../../macros.ts';
import type { PackageOpts } from "../../options.ts";
import type { RGB } from "../../types.ts";
import { colorSets, type ColorSet } from "./xcolor-names.ts";


// the specification of a color in one model: its components, e.g. [1, 0, 0] in rgb; a value of the HTML model, e.g.
// "FF0000"; or a name in the named model
export type ColorSpec = number[] | string;

// a color: its specification in each model it was defined in, e.g. { rgb: [1, 0, 0], HTML: "FF0000" }
export type ColorData = Record<string, ColorSpec>;

export interface SpecItem
{
    name: string;
    speclist: ColorSpec[];
}

export interface ColorModels
{
    models: string[];
    core?: any;
}

/**
 * A parsed color expression (xcolor, 2.3.2): a name, the colors it is mixed with in turn, and whether it is the
 * complement (an odd number of minus signs). E.g. -red!30!blue!50: red, mixed 30% with blue, the result mixed 50% with
 * white, and of that the complement. An extended expression, a color series or a function is not supported: it only
 * has the source.
 */
export interface ColorExpression
{
    source: string;                             // the expression as written
    name?: string;                              // "." is the current color
    mix?: { pct: number; name: string }[];
    complement?: boolean;
}


// the core models of xcolor: the models in which colors are computed
type CoreModel = "rgb" | "cmy" | "cmyk" | "hsb" | "gray";

// a color in a core model, e.g. { model: "hsb", values: [ 0, 1, 1 ] }
interface CoreColor
{
    model: CoreModel;
    values: readonly number[];
}


// the base colors of xcolor (xcolor.pdf, 2.4.1), in the models in which xcolor defines them
const baseColors: Record<string, ColorData> = {
    red:       { rgb: [ 1, 0, 0 ] },
    green:     { rgb: [ 0, 1, 0 ] },
    blue:      { rgb: [ 0, 0, 1 ] },
    brown:     { rgb: [ .75, .5, .25 ] },
    lime:      { rgb: [ .75, 1, 0 ] },
    orange:    { rgb: [ 1, .5, 0 ] },
    pink:      { rgb: [ 1, .75, .75 ] },
    purple:    { rgb: [ .75, 0, .25 ] },
    teal:      { rgb: [ 0, .5, .5 ] },
    violet:    { rgb: [ .5, 0, .5 ] },
    cyan:      { cmyk: [ 1, 0, 0, 0 ] },
    magenta:   { cmyk: [ 0, 1, 0, 0 ] },
    yellow:    { cmyk: [ 0, 0, 1, 0 ] },
    olive:     { cmyk: [ 0, 0, 1, .5 ] },
    black:     { gray: [ 0 ] },
    darkgray:  { gray: [ .25 ] },
    gray:      { gray: [ .5 ] },
    lightgray: { gray: [ .75 ] },
    white:     { gray: [ 1 ] }
};

// the color of the text at the beginning, like \color{black}
const black: CoreColor = { model: "gray", values: [ 0 ] };

const clamp = (c: number) => Math.min(Math.max(c, 0), 1);

function hsbToRgb(h: number, s: number, b: number): RGB
{
    // a hue outside of [0, 1] is taken modulo 1
    const i = (Math.floor(h * 6) % 6 + 6) % 6, f = h * 6 - Math.floor(h * 6);
    const p = b * (1 - s), q = b * (1 - f * s), t = b * (1 - (1 - f) * s);
    return ([[b, t, p], [q, b, p], [p, b, t], [p, q, b], [t, p, b], [b, p, q]] as RGB[])[i];
}

// xcolor's conversion rgb to hsb (xcolor.pdf, 6.3, "Conversion rgb to hsb (2)")
function rgbToHsb([ r, g, b ]: readonly number[]): number[]
{
    const phi = (x: number, y: number, z: number, u: number, v: number) =>
        [ (u * (x - z) + v * (x - y)) / (6 * (x - z)), (x - z) / x, x ];

    switch (4 * +(r >= g) + 2 * +(g >= b) + +(b >= r)) {
        case 1:  return phi(b, g, r, 3, 1);
        case 2:  return phi(g, r, b, 1, 1);
        case 3:  return phi(g, b, r, 3, -1);
        case 4:  return phi(r, b, g, 5, 1);
        case 5:  return phi(b, r, g, 5, -1);
        case 6:  return phi(r, g, b, 1, -1);
        default: return [ 0, 0, b ];        // r = g = b
    }
}

// xcolor's conversion cmy to cmyk, with its default undercolor removal and black generation (\adjustUCRBG{1,1,1,1})
function cmyToCmyk(v: readonly number[]): number[]
{
    const k = Math.min(v[0], v[1], v[2]);
    return [ ...v.map(c => clamp(c - k)), k ];
}

// xcolor's own conversions between the core models (xcolor.pdf, 6.3); the other pairs are converted via a third model,
// see convert()
const conversions: Record<string, (v: readonly number[]) => readonly number[]> = {
    "rgb-cmy":   v => v.map(c => 1 - c),
    "rgb-hsb":   rgbToHsb,
    "rgb-gray":  ([ r, g, b ]) => [ 0.3 * r + 0.59 * g + 0.11 * b ],
    "cmy-rgb":   v => v.map(c => 1 - c),
    "cmy-cmyk":  cmyToCmyk,
    "cmy-gray":  ([ c, m, y ]) => [ 1 - (0.3 * c + 0.59 * m + 0.11 * y) ],
    "cmyk-cmy":  ([ c, m, y, k ]) => [ c, m, y ].map(x => Math.min(1, x + k)),
    "cmyk-gray": ([ c, m, y, k ]) => [ 1 - Math.min(1, 0.3 * c + 0.59 * m + 0.11 * y + k) ],
    "hsb-rgb":   ([ h, s, b ]) => hsbToRgb(h, s, b),
    "gray-rgb":  ([ g ]) => [ g, g, g ],
    "gray-cmy":  ([ g ]) => [ 1 - g, 1 - g, 1 - g ],
    "gray-cmyk": ([ g ]) => [ 0, 0, 0, 1 - g ],
    "gray-hsb":  ([ g ]) => [ 0, 0, g ]
};

// a color in another core model; like in xcolor, cmyk is converted from and to via cmy, the others via rgb
function convert(color: CoreColor, model: CoreModel): CoreColor
{
    if (color.model === model)
        return color;

    const conversion = conversions[`${color.model}-${model}`];
    if (conversion)
        return { model, values: conversion(color.values) };

    const via = color.model === "cmyk" || model === "cmyk" ? "cmy" : "rgb";
    return convert(convert(color, via), model);
}

// a color in rgb for the generator, each component clipped to [0, 1]
function toRgb(color: CoreColor): RGB
{
    const [ r, g, b ] = convert(color, "rgb").values.map(clamp);
    return [ r, g, b ];
}

// the complement of a color, in its model (xcolor.pdf, 6.3); in rgb, it is always the complement of the color in rgb
function complement(color: CoreColor): CoreColor
{
    const { model, values } = color;

    switch (model) {
        case "hsb": {
            const [ h, s, b ] = values, b2 = 1 - b * (1 - s);
            return { model, values: [ h < 0.5 ? h + 0.5 : h - 0.5, b2 === 0 ? 0 : b * s / b2, b2 ] };
        }
        case "cmyk":
            return convert(complement(convert(color, "cmy")), "cmyk");
        default:
            return { model, values: values.map(c => 1 - c) };
    }
}

// p of the color a and 1 - p of the values b in the model of a
function mix(a: CoreColor, b: readonly number[], p: number): CoreColor
{
    return { model: a.model, values: a.values.map((c, i) => p * c + (1 - p) * b[i]) };
}

// xcolor's constants for mixing with white, gray and black in a core model, which it uses instead of these colors
// (\XC@clr@<model>@<name> in xcolor.sty): in hsb, they have the hue of the other color, so that a tint, tone or shade
// keeps the hue (xcolor.pdf, 6.1); in the other models, they are the converted colors
const mixConstants: Record<CoreModel, Map<string, (hue: number) => readonly number[]>> = {
    rgb:  new Map([ [ "white", () => [ 1, 1, 1 ] ] ]),
    cmy:  new Map([ [ "white", () => [ 0, 0, 0 ] ] ]),
    cmyk: new Map([ [ "white", () => [ 0, 0, 0, 0 ] ] ]),
    hsb:  new Map([ [ "white", hue => [ hue, 0, 1 ] ], [ "gray", hue => [ hue, 0, 0.5 ] ], [ "black", hue => [ hue, 0, 0 ] ] ]),
    gray: new Map([ [ "white", () => [ 1 ] ] ])
};

// xcolor's default \rangetHsb: the hue° x of tHsb is the hue° y of Hsb, linear in between, with 0,0 and 360,360 (360 is
// \rangeHsb) at the ends
const tHsbHues = [ [ 0, 0 ], [ 60, 30 ], [ 120, 60 ], [ 180, 120 ], [ 210, 180 ], [ 240, 240 ], [ 360, 360 ] ];

// the hue° in Hsb of a hue° in tHsb
function tHsbToHsb(hue: number): number
{
    for (let i = 1; i < tHsbHues.length; i++) {
        const [ x0, y0 ] = tHsbHues[i - 1], [ x1, y1 ] = tHsbHues[i];
        if (hue < x1)
            return y0 + (y1 - y0) / (x1 - x0) * (hue - x0);
    }

    return hue;
}

// the color of a wavelength in nm, in hsb, with the correction γ = 1 like xcolor's implementation
function waveToHsb(lambda: number): [ number, number, number ]
{
    const hue = lambda < 440 ? 4 + clamp((lambda - 440) / (380 - 440))
              : lambda < 490 ? 4 - clamp((lambda - 440) / (490 - 440))
              : lambda < 510 ? 2 + clamp((lambda - 510) / (490 - 510))
              : lambda < 580 ? 2 - clamp((lambda - 510) / (580 - 510))
              : lambda < 645 ?     clamp((lambda - 645) / (580 - 645))
              : 0;

    // the intensity falls off near the limits of vision
    const brightness = lambda < 420 ? clamp(0.3 + 0.7 * (lambda - 380) / (420 - 380))
                     : lambda > 700 ? clamp(0.3 + 0.7 * (lambda - 780) / (700 - 780))
                     : 1;

    return [ hue / 6, 1, brightness ];
}

// a spec in a model other than named, as a color in the core model of that model, like xcolor defines it (xcolor.pdf,
// 2.2 and 6.3), or undefined if the spec doesn't fit the model; with xcolor's default ranges of the models (\rangeRGB,
// \rangeHSB, \rangeGray, \rangeHsb, \rangetHsb); named is resolved when a color is made, see #makeColor
function specToColor(model: string, spec: ColorSpec): CoreColor | undefined
{
    const v = Array.isArray(spec) ? spec : [];

    switch (model) {
        case "rgb":
        case "cmy":
        case "hsb":  return v.length === 3 ? { model: model as CoreModel, values: v } : undefined;
        case "cmyk": return v.length === 4 ? { model: "cmyk", values: v } : undefined;
        case "gray": return v.length === 1 ? { model: "gray", values: v } : undefined;
        case "RGB":  return v.length === 3 ? { model: "rgb", values: v.map(c => c / 255) } : undefined;
        case "HSB":  return v.length === 3 ? { model: "hsb", values: v.map(c => c / 240) } : undefined;
        case "Gray": return v.length === 1 ? { model: "gray", values: [ v[0] / 15 ] } : undefined;
        case "Hsb":  return v.length === 3 ? { model: "hsb", values: [ v[0] / 360, v[1], v[2] ] } : undefined;
        case "tHsb": return v.length === 3 ? { model: "hsb", values: [ tHsbToHsb(v[0]) / 360, v[1], v[2] ] } : undefined;
        case "wave": return v.length === 1 ? { model: "hsb", values: waveToHsb(v[0]) } : undefined;
        case "HTML": {
            const hex = String(spec).padStart(6, "0");
            return /^[0-9a-f]{6}$/i.test(hex)
                ? { model: "rgb", values: [ 0, 2, 4 ].map(i => parseInt(hex.substring(i, i + 2), 16) / 255) }
                : undefined;
        }
        default:
            return undefined;
    }
}

// a color in the first of its models whose spec fits it, or undefined if there is none
function dataToColor(color: ColorData): CoreColor | undefined
{
    for (const [ model, spec ] of Object.entries(color)) {
        const c = specToColor(model, spec);
        if (c)
            return c;
    }

    return undefined;
}

function isExpression(arg: unknown): arg is ColorExpression
{
    return typeof (arg as ColorExpression | undefined)?.source === "string";
}


// The color of the text that this package set, as a group-local value of the generator, which only keeps the RGB:
// with it, the current color "." keeps its model. It also has the RGB that it gave the generator: if
// the generator has another one, something else has set the color since.
interface TextColor
{
    rgb: RGB;
    color: CoreColor;
}

const textColor = Symbol("xcolor: color of the text");

// The colors that the document defines are group-local values of the generator, one for each name: a color
// that is defined in a group is only defined until the end of the group, unless it is defined globally.
const colorKey = (name: string) => `xcolor.color.${name}`;

// whether colors are defined globally, a group-local value: xcolor's switch \ifglobalcolors
const globalColors = Symbol("xcolor: \\ifglobalcolors");

// the macros that \xglobal makes global: those of xcolor's \xglobal@list that are implemented;
// each of them needs to reset #xglobal when it is done
const xglobalMacros = new Set([ "definecolor", "definecolors", "definecolorset", "providecolors" ]);


export class XColor
{
    public g: Generator;
    private options?: PackageOpts

    // the predefined colors, which are global: the base colors and those of the options, like dvipsnames
    #predefined = new Map<string, ColorData>(Object.entries(baseColors));

    // the colors that the options with a star (like dvipsnames*) prepare for \definecolors and \providecolors
    #prepared = new Map<string, ColorData>();

    // \xglobal came right before the macro that is running now, one of xglobalMacros: its definition is global
    #xglobal = false;

    // CTOR
    constructor(generator: Generator, options?: PackageOpts)
    {
        this.g = generator;
        this.options = options;

        if (!this.options)
            return

        // the sets of predefined colors that were already loaded during the processing of the options
        const loaded = new Set<string>();

        // in the order of the options: those of the documentclass, then those of \usepackage
        for (const opt of this.options.keys()) {

            // xcolor, 2.1.2
            switch (opt) {
                // target color mode
                case "natural":
                case "rgb":
                case "cmy":
                case "cmyk":
                case "hsb":
                case "gray":
                case "RGB":
                case "HTML":
                case "HSB":
                case "Gray":
                case "monochrome":
                    break;

                // predefined colors: like in xcolor 3.02, a set overrides the colors of the sets before it; with a
                // star, its colors are only prepared for \definecolors and \providecolors; of the two options of a
                // set, only the first one counts
                case "dvipsnames":
                case "dvipsnames*":
                case "svgnames":
                case "svgnames*":
                case "x11names":
                case "x11names*": {
                    const set = opt.replace(/\*$/, "") as keyof typeof colorSets;
                    if (!loaded.has(set))
                        this.#addColors(opt.endsWith("*") ? this.#prepared : this.#predefined, colorSets[set]);
                    loaded.add(set);
                    break;
                }

                default:
                    break;
            }
        }
    }

    #addColors(colors: Map<string, ColorData>, set: ColorSet): void
    {
        for (const [ name, spec ] of Object.entries(set.colors))
            colors.set(name, { [set.model]: [ ...spec ] });
    }

    // defining colors

    // return the color of the name, or undefined if it is not defined
    #color(name: string): ColorData | undefined
    {
        return (this.g.local(colorKey(name)) as ColorData | undefined) ?? this.#predefined.get(name);
    }

    // define a color: until the end of the current group, or globally after \xglobal or \globalcolorstrue
    #define(name: string, color: ColorData): void
    {
        if (this.#xglobal || this.g.local(globalColors) === true)
            this.g.setGlobal(colorKey(name), color);
        else
            this.g.setLocal(colorKey(name), color);
    }

    // \xglobal: if one of xglobalMacros comes right after it, its definition is global
    // if anything else comes after it, it does nothing (while xcolor makes it \global)
    @Macro('HV')
    @Args('cs-peek')
    xglobal(next: string | undefined): void
    {
        this.#xglobal = next !== undefined && xglobalMacros.has(next);
    }

    // \globalcolorstrue and \globalcolorsfalse:
    // whether colors are defined globally from now on, until the end of the group
    @Macro('HV')
    globalcolorstrue(): void
    {
        this.g.setLocal(globalColors, true);
    }

    @Macro('HV')
    globalcolorsfalse(): void
    {
        this.g.setLocal(globalColors, false);
    }

    // \definecolorset[type]{model-list}{head}{tail}{set spec}
    @Macro('HV')
    @Args('i?', 'c-ml', 'ie', 'ie', 'c-ssp')
    definecolorset(type: string | undefined, models: ColorModels, hd: string | undefined, tl: string | undefined, setspec: SpecItem[]): void
    {
        if (type !== undefined && type !== "named" && type !== "ps")
            this.g.error("unknown color type");

        const head = hd ?? "";
        const tail = tl ?? "";

        for (const spec of setspec)
            this.#definecolor(type, head + spec.name + tail, models, spec.speclist);

        this.#xglobal = false;
    }

    // \definecolor[type]{name}{model-list}{color spec list}
    @Macro('HV')
    @Args('i?', 'k', 'c-ml', 'c-spl')
    definecolor(type: string | undefined, name: string, models: ColorModels, colorspec: ColorSpec[]): void
    {
        this.#definecolor(type, name, models, colorspec);
        this.#xglobal = false;
    }

    #definecolor(type: string | undefined, name: string, models: ColorModels, colorspec: ColorSpec[]): void
    {
        if (type !== undefined && type !== "named" && type !== "ps")
            this.g.error("unknown color type");

        if (models.models.length !== colorspec.length)
            this.g.error("color models and specs don't match");

        // TODO: deal with models.core

        this.#define(name, this.#makeColor(models.models, colorspec));
    }

    // A color given by a model list and a spec list, like the arguments of \definecolor and of the color macros. Like
    // in xcolor, a spec of the named model is the color of that name when it is given, so it doesn't change with that
    // color, and colors cannot refer to each other in a loop. Of the models, xcolor uses only the first one (if the
    // target model is natural), so of a model that comes again only the first spec counts, and an undefined name is an
    // error only in the first model; LaTeX.js uses the other models only if the spec of the first one doesn't fit it.
    #makeColor(models: string[], specs: ColorSpec[]): ColorData
    {
        const color: ColorData = {};

        models.forEach((model, i) => {
            const spec = specs[i];

            if (model !== "named")
                color[model] ??= spec;
            else {
                const named = typeof spec === "string" ? this.#color(spec) : undefined;
                if (named)
                    for (const [ m, s ] of Object.entries(named))
                        color[m] ??= s;
                else if (i === 0)
                    this.g.error(`undefined color '${spec}'`);
            }
        });

        return color;
    }

    // \definecolors{id-list}: define prepared colors (see #prepared), each by its name, or as name=prepared name; a
    // name that was not prepared is ignored, and so is every name in the document, see #definePrepared()
    @Macro('HV')
    @Args('kv')
    definecolors(ids: Map<string, string | true>): void
    {
        this.#definePrepared(ids, false);
    }

    // \providecolors{id-list}: like \definecolors, but only the colors that are not defined yet
    @Macro('HV')
    @Args('kv')
    providecolors(ids: Map<string, string | true>): void
    {
        this.#definePrepared(ids, true);
    }

    #definePrepared(ids: Map<string, string | true>, provide: boolean): void
    {
        // xcolor deletes the prepared colors at \begin{document}, so in the document, nothing is defined
        if (!this.g._inDocument)
            for (const [ name, source ] of ids) {
                const color = this.#prepared.get(source === true ? name : source);
                if (color && !(provide && this.#color(name)))
                    this.#define(name, color);
            }

        this.#xglobal = false;
    }


    // determining colors

    // the color of a name in an expression, or undefined if no spec of it fits its model; "." is the current color, and
    // like in xcolor, a name that is not defined is an error
    #nameToColor(name: string): CoreColor | undefined
    {
        if (name === ".") {
            // a color of the text that this package didn't set counts as rgb
            const rgb = this.g._activeAttributeValue("color");
            const own = this.g.local(textColor) as TextColor | undefined;
            return !rgb ? black : own?.rgb === rgb ? own.color : { model: "rgb", values: rgb };
        }

        const color = this.#color(name);
        return color ? dataToColor(color) : this.g.error(`undefined color '${name}'`);
    }

    // The color of an expression, or undefined if it or one of its colors is not supported. Like in xcolor (xcolor.pdf,
    // 2.3.2), each mix is computed in the model of the color so far, into which the other color is converted; but a
    // color so far in gray is converted into the model of the other color. A name that is not defined is an error, also
    // after a color that is not supported, but not with 100%: then xcolor doesn't look it up.
    #exprToColor(expr: ColorExpression): CoreColor | undefined
    {
        if (expr.name === undefined)
            return undefined;

        let color = this.#nameToColor(expr.name);

        for (const { pct, name } of expr.mix ?? []) {
            // 100% of the color so far
            const p = clamp(pct / 100);
            if (p === 1)
                continue;

            // white, gray and black as constants in the model of the color so far
            const constant = color && mixConstants[color.model].get(name);
            if (color && constant && p > 0) {
                color = mix(color, constant(color.values[0]), p);
                continue;
            }

            // with 0%, the other color, in its model
            const other = this.#nameToColor(name);
            if (p === 0 || !color || !other)
                color = p === 0 ? other : undefined;
            else if (color.model === "gray")
                color = mix(convert(color, other.model), other.values, p);
            else
                color = mix(color, convert(other, color.model).values, p);
        }

        return color && expr.complement ? complement(color) : color;
    }

    // The colors given by the arguments of a color macro before its text: an expression for each color, or a model
    // list and a spec list for each color (see #makeColor). A color that is not defined is an error; one that is not
    // supported (an extended expression, a color series or a function), or whose spec doesn't fit its model, is
    // reported on the console and undefined.
    #colorsOf(args: unknown[]): (CoreColor | undefined)[]
    {
        if (isExpression(args[0]))
            return (args as ColorExpression[]).map(expr => {
                const color = this.#exprToColor(expr);
                if (!color)
                    console.warn(`warning: color '${expr.source}' not supported`);
                return color;
            });

        const [ models, ...specs ] = args as [ ColorModels, ...ColorSpec[][] ];

        return specs.map(spec => {
            const color = dataToColor(this.#makeColor(models.models, spec));
            if (!color)
                console.warn(`warning: color [${models.models.join("/")}]{${spec.join("/")}} not supported`);
            return color;
        });
    }


    // using colors

    // \color{expression} or \color[model-list]{spec-list}: the color of the text until the end of the group
    @Macro('HV')
    @Args([["c-ml?", "c-spl"], ["c"]], "is")      // like in LaTeX, \color ignores the spaces after it
    color(...args: unknown[]): void
    {
        const [ color ] = this.#colorsOf(args);
        if (!color)
            return;

        const rgb = toRgb(color);
        this.g.setColor(rgb);
        this.g.setLocal(textColor, { rgb, color } satisfies TextColor);
    }

    // \textcolor{expression}{text} or \textcolor[model-list]{spec-list}{text}: like {\color...text}
    //
    // Declared "X g" like the font commands: called first with the color only, before the text is parsed, to begin a
    // group with the color; then with the text too, to end it.
    @Macro('H')
    @Args([["c-ml?", "c-spl"], ["c"]], "X", "g")
    textcolor(...args: unknown[]): unknown[] | void
    {
        // the color is one argument, an expression, or two, a model list and a spec list
        const n = isExpression(args[0]) ? 1 : 2;

        if (args.length === n) {
            this.g.enterGroup();
            this.color(...args);
            return;
        }

        // an empty text is undefined
        const text = args[n] === undefined ? undefined : this.g.addAttributes(args[n]);
        this.g.exitGroup();
        return [ text ];
    }

    // \colorbox{expression}{text} or \colorbox[model-list]{spec-list}{text}
    @Macro('H')
    @Args([["c-ml?", "c-spl"], ["c"]], "hg")
    colorbox(...args: unknown[]): unknown[]
    {
        const [ background ] = this.#colorsOf(args.slice(0, -1));
        return [ this.g.createColorBox(args.at(-1), background && toRgb(background)) ];
    }

    // \fcolorbox{frame}{background}{text} or \fcolorbox[model-list]{frame spec-list}{background spec-list}{text}
    @Macro('H')
    @Args([["c-ml?", "c-spl", "c-spl"], ["c", "c"]], "hg")
    fcolorbox(...args: unknown[]): unknown[]
    {
        const [ frame, background ] = this.#colorsOf(args.slice(0, -1));
        return [ this.g.createColorBox(args.at(-1), background && toRgb(background), { color: frame && toRgb(frame) }) ];
    }
}
