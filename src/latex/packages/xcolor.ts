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


// the base colors of xcolor (xcolor.pdf, section 4.1)
const baseColors: Record<string, RGB> = {
    red:       [1, 0, 0],
    green:     [0, 1, 0],
    blue:      [0, 0, 1],
    cyan:      [0, 1, 1],
    magenta:   [1, 0, 1],
    yellow:    [1, 1, 0],
    black:     [0, 0, 0],
    white:     [1, 1, 1],
    gray:      [.5, .5, .5],
    darkgray:  [.25, .25, .25],
    lightgray: [.75, .75, .75],
    brown:     [.75, .5, .25],
    lime:      [.75, 1, 0],
    olive:     [.5, .5, 0],
    orange:    [1, .5, 0],
    pink:      [1, .75, .75],
    purple:    [.75, 0, .25],
    teal:      [0, .5, .5],
    violet:    [.5, 0, .5]
};

const clamp = (c: number) => Math.min(Math.max(c, 0), 1);

function hsbToRgb(h: number, s: number, b: number): RGB
{
    const i = Math.floor(h * 6) % 6, f = h * 6 - Math.floor(h * 6);
    const p = b * (1 - s), q = b * (1 - f * s), t = b * (1 - (1 - f) * s);
    return ([[b, t, p], [q, b, p], [p, b, t], [p, q, b], [t, p, b], [b, p, q]] as RGB[])[i];
}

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

// the color of a spec in a model other than named, or undefined if the model is not supported or the spec doesn't fit
// it; the conversions are the ones of xcolor.pdf, section 6.3 (named is resolved when a color is made, see #makeColor),
// with xcolor's default ranges of the models (\rangeRGB, \rangeHSB, \rangeGray, \rangeHsb, \rangetHsb)
function specToRgb(model: string, spec: ColorSpec): RGB | undefined
{
    const v = Array.isArray(spec) ? spec : [];
    let rgb: readonly number[] | undefined;

    switch (model) {
        case "rgb":  rgb = v.length === 3 ? v : undefined; break;
        case "RGB":  rgb = v.length === 3 ? v.map(c => c / 255) : undefined; break;
        case "gray": rgb = v.length === 1 ? [ v[0], v[0], v[0] ] : undefined; break;
        case "Gray": rgb = v.length === 1 ? [ v[0] / 15, v[0] / 15, v[0] / 15 ] : undefined; break;
        case "cmy":  rgb = v.length === 3 ? v.map(c => 1 - c) : undefined; break;
        case "cmyk": rgb = v.length === 4 ? v.slice(0, 3).map(c => 1 - Math.min(1, c + v[3])) : undefined; break;
        case "hsb":  rgb = v.length === 3 ? hsbToRgb(v[0], v[1], v[2]) : undefined; break;
        case "HSB":  rgb = v.length === 3 ? hsbToRgb(v[0] / 240, v[1] / 240, v[2] / 240) : undefined; break;
        case "Hsb":  rgb = v.length === 3 ? hsbToRgb(v[0] / 360, v[1], v[2]) : undefined; break;
        case "tHsb": rgb = v.length === 3 ? hsbToRgb(tHsbToHsb(v[0]) / 360, v[1], v[2]) : undefined; break;
        case "wave": rgb = v.length === 1 ? hsbToRgb(...waveToHsb(v[0])) : undefined; break;
        case "HTML": {
            const hex = String(spec).padStart(6, "0");
            rgb = /^[0-9a-f]{6}$/i.test(hex) ? [ 0, 2, 4 ].map(i => parseInt(hex.substring(i, i + 2), 16) / 255) : undefined;
            break;
        }
    }

    return rgb && [ clamp(rgb[0]), clamp(rgb[1]), clamp(rgb[2]) ];
}

// a color in the first of its models that is supported, or undefined if there is none
function dataToRgb(color: ColorData): RGB | undefined
{
    for (const [ model, spec ] of Object.entries(color)) {
        const rgb = specToRgb(model, spec);
        if (rgb)
            return rgb;
    }

    return undefined;
}

// p of the color a and 1 - p of b
function mix(a: RGB, b: RGB, p: number): RGB
{
    return [ p * a[0] + (1 - p) * b[0], p * a[1] + (1 - p) * b[1], p * a[2] + (1 - p) * b[2] ];
}

function isExpression(arg: unknown): arg is ColorExpression
{
    return typeof (arg as ColorExpression | undefined)?.source === "string";
}


export class XColor
{
    public g: Generator;
    private options?: PackageOpts

    // the defined colors
    public colors = new Map<string, ColorData>(
        Object.entries(baseColors).map(([ name, rgb ]) => [ name, { rgb: [ ...rgb ] } ])
    );

    // the colors that the options with a star (like dvipsnames*) prepare for \definecolors and \providecolors
    #prepared = new Map<string, ColorData>();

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
                        this.#addColors(opt.endsWith("*") ? this.#prepared : this.colors, colorSets[set]);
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

    // \definecolorset[type]{model-list}{head}{tail}{set spec}
    @Macro('HV')
    @Args('i?', 'c-ml', 'ie', 'ie', 'c-ssp')
    public definecolorset(type: string | undefined, models: ColorModels, hd: string | undefined, tl: string | undefined, setspec: SpecItem[]): void
    {
        if (type !== undefined && type !== "named" && type !== "ps")
            this.g.error("unknown color type");

        const head = hd ?? "";
        const tail = tl ?? "";

        for (const spec of setspec)
            this.definecolor(type, head + spec.name + tail, models, spec.speclist);
    }

    // \definecolor[type]{name}{model-list}{color spec list}
    @Macro('HV')
    @Args('i?', 'k', 'c-ml', 'c-spl')
    public definecolor(type: string | undefined, name: string, models: ColorModels, colorspec: ColorSpec[]): void
    {
        if (type !== undefined && type !== "named" && type !== "ps")
            this.g.error("unknown color type");

        if (models.models.length !== colorspec.length)
            this.g.error("color models and specs don't match");

        // TODO: deal with models.core

        this.colors.set(name, this.#makeColor(models.models, colorspec));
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
                const named = typeof spec === "string" ? this.colors.get(spec) : undefined;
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
    // name that was not prepared is ignored
    @Macro('HV')
    @Args('kv')
    public definecolors(ids: Map<string, string | true>): void
    {
        this.#definePrepared(ids, false);
    }

    // \providecolors{id-list}: like \definecolors, but only the colors that are not defined yet
    @Macro('HV')
    @Args('kv')
    public providecolors(ids: Map<string, string | true>): void
    {
        this.#definePrepared(ids, true);
    }

    #definePrepared(ids: Map<string, string | true>, provide: boolean): void
    {
        for (const [ name, source ] of ids) {
            const color = this.#prepared.get(source === true ? name : source);
            if (color && !(provide && this.colors.has(name)))
                this.colors.set(name, color);
        }
    }


    // determining colors

    // the color of a name in an expression, or undefined if none of its models is supported; "." is the current color,
    // and like in xcolor, a name that is not defined is an error
    #nameToRgb(name: string): RGB | undefined
    {
        if (name === ".")
            return this.g._activeAttributeValue("color") ?? baseColors.black;

        const color = this.colors.get(name);
        return color ? dataToRgb(color) : this.g.error(`undefined color '${name}'`);
    }

    // the color of an expression, or undefined if it or one of its colors is not supported; the colors are mixed in rgb,
    // while xcolor mixes in the model of the first color, which gives other colors for hsb and for cmyk with c + k > 1
    #exprToRgb(expr: ColorExpression): RGB | undefined
    {
        if (expr.name === undefined)
            return undefined;

        let rgb = this.#nameToRgb(expr.name);

        // each name, also after one that is not supported: one that is not defined is an error
        for (const { pct, name } of expr.mix ?? []) {
            const other = this.#nameToRgb(name);
            rgb = rgb && other && mix(rgb, other, clamp(pct / 100));
        }

        return rgb && expr.complement ? [ 1 - rgb[0], 1 - rgb[1], 1 - rgb[2] ] : rgb;
    }

    // The colors given by the arguments of a color macro before its text: an expression for each color, or a model
    // list and a spec list for each color (see #makeColor). A color that is not defined is an error; one that is not
    // supported (an extended expression, a color series or a function), or whose spec doesn't fit its model, is
    // reported on the console and undefined.
    private colorsOf(args: unknown[]): (RGB | undefined)[]
    {
        if (isExpression(args[0]))
            return (args as ColorExpression[]).map(expr => {
                const rgb = this.#exprToRgb(expr);
                if (!rgb)
                    console.warn(`warning: color '${expr.source}' not supported`);
                return rgb;
            });

        const [ models, ...specs ] = args as [ ColorModels, ...ColorSpec[][] ];

        return specs.map(spec => {
            const rgb = dataToRgb(this.#makeColor(models.models, spec));
            if (!rgb)
                console.warn(`warning: color [${models.models.join("/")}]{${spec.join("/")}} not supported`);
            return rgb;
        });
    }


    // using colors

    // \color{expression} or \color[model-list]{spec-list}: the color of the text until the end of the group
    @Macro('HV')
    @Args([["c-ml?", "c-spl"], ["c"]], "is")      // like in LaTeX, \color ignores the spaces after it
    public color(...args: unknown[]): void
    {
        const [ color ] = this.colorsOf(args);
        if (color)
            this.g.setColor(color);
    }

    // \textcolor{expression}{text} or \textcolor[model-list]{spec-list}{text}: like {\color...text}
    //
    // Declared "X g" like the font commands: called first with the color only, before the text is parsed, to begin a
    // group with the color; then with the text too, to end it.
    @Macro('H')
    @Args([["c-ml?", "c-spl"], ["c"]], "X", "g")
    public textcolor(...args: unknown[]): unknown[] | void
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
    public colorbox(...args: unknown[]): unknown[]
    {
        const [ background ] = this.colorsOf(args.slice(0, -1));
        return [ this.g.createColorBox(args.at(-1), background) ];
    }

    // \fcolorbox{frame}{background}{text} or \fcolorbox[model-list]{frame spec-list}{background spec-list}{text}
    @Macro('H')
    @Args([["c-ml?", "c-spl", "c-spl"], ["c", "c"]], "hg")
    public fcolorbox(...args: unknown[]): unknown[]
    {
        const [ frame, background ] = this.colorsOf(args.slice(0, -1));
        return [ this.g.createColorBox(args.at(-1), background, { color: frame }) ];
    }
}
