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

// the color of a spec in a model other than named, or undefined if the model is not supported or the spec doesn't fit
// it; the conversions are the ones of xcolor.pdf, section 6.3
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
        case "HTML": {
            const hex = String(spec).padStart(6, "0");
            rgb = /^[0-9a-f]{6}$/i.test(hex) ? [ 0, 2, 4 ].map(i => parseInt(hex.substring(i, i + 2), 16) / 255) : undefined;
            break;
        }
    }

    return rgb && [ clamp(rgb[0]), clamp(rgb[1]), clamp(rgb[2]) ];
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

        const color: ColorData = {};

        // TODO: deal with models.core

        for (let i = 0; i < models.models.length; i++) {
            const model = models.models[i];
            color[model] = colorspec[i];
        }

        this.colors.set(name, color);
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

    // the color of a spec in one model, or undefined if the model is not supported or the spec doesn't fit it; a spec
    // of the named model is the name of another color, of which only the other models count, so that colors cannot
    // refer to each other in a loop
    #specToRgb(model: string, spec: ColorSpec, named: boolean = true): RGB | undefined
    {
        if (model !== "named")
            return specToRgb(model, spec);

        return named && typeof spec === "string" ? this.#nameToRgb(spec, false) : undefined;
    }

    // the color of the given name in the first of its models that is supported, or undefined if there is none;
    // "." is the current color
    #nameToRgb(name: string, named: boolean = true): RGB | undefined
    {
        if (name === ".")
            return this.g._activeAttributeValue("color") ?? baseColors.black;

        for (const [ model, spec ] of Object.entries(this.colors.get(name) ?? {})) {
            const rgb = this.#specToRgb(model, spec, named);
            if (rgb)
                return rgb;
        }

        return undefined;
    }

    // the color of an expression, or undefined if it is not supported or one of its colors is not defined
    #exprToRgb(expr: ColorExpression): RGB | undefined
    {
        if (expr.name === undefined)
            return undefined;

        let rgb = this.#nameToRgb(expr.name);

        for (const { pct, name } of expr.mix ?? []) {
            const other = this.#nameToRgb(name);
            if (!rgb || !other)
                return undefined;

            rgb = mix(rgb, other, clamp(pct / 100));
        }

        return rgb && expr.complement ? [ 1 - rgb[0], 1 - rgb[1], 1 - rgb[2] ] : rgb;
    }

    // The colors given by the arguments of a color macro before its text: an expression for each color, or a model
    // list and a spec list for each color, of which the first model that is supported counts. A color that is not
    // defined or not supported is reported on the console and undefined.
    private colorsOf(args: unknown[]): (RGB | undefined)[]
    {
        if (isExpression(args[0]))
            return (args as ColorExpression[]).map(expr => {
                const rgb = this.#exprToRgb(expr);
                if (!rgb)
                    console.warn(`warning: color '${expr.source}' ${expr.name === undefined ? "not supported" : "undefined"}`);
                return rgb;
            });

        const [ models, ...specs ] = args as [ ColorModels, ...ColorSpec[][] ];

        return specs.map(spec => {
            for (let i = 0; i < models.models.length; i++) {
                const rgb = this.#specToRgb(models.models[i], spec[i]);
                if (rgb)
                    return rgb;
            }

            console.warn(`warning: color [${models.models.join("/")}]{${spec.join("/")}} not supported`);
            return undefined;
        });
    }


    // using colors

    // {name/expression} or [model-list]{color spec list}
    @Macro('HV')
    @Args([["c-ml?", "c-spl"], ["c"]], "is")      // like in LaTeX, \color ignores the spaces after it
    public color(...args: any[]): void
    {
        if (args.length === 1)
            console.log("got color expression");
        else
            console.log("got model/color spec");
    }

    // args.\color =       <[ HV c-ml? c-spl ]>
    // \color      : (model, colorspec) ->

    // {name/expression}{text} or [model-list]{color spec list}{text}
    //
    // Like in xcolor (\leavevmode{\color...text}), it leaves vertical mode and its text is a group; declared
    // "X g" like the font commands: called first with the color only, before the text is parsed, then with the
    // parsed text too.
    @Macro('H')
    @Args([["c-ml?", "c-spl"], ["c"]], "X", "g")
    public textcolor(...args: any[]): Node[] | void
    {
        const text = args[args.length - 1];
        if (typeof text?.nodeType !== "number") {
            this.g.leaveVmode();
            this.g.enterGroup();
            return;
        }

        this.g.exitGroup();
        const color = this.css(args.slice(0, -1));
        if (!color)
            return [ text ];

        const el = this.g.create(Elements.inline, text as Node) as HTMLElement;
        el.style.color = color;
        return [ el ];
    }

    // \colorbox{name}{text}
    // \colorbox[model]{specification}{text}
    @Macro('H')
    @Args([["c-ml?", "c-spl"], ["c"]], "hg")
    public colorbox(...args: any[]): Node[]
    {
        const el = this.g.create(Elements.inline, args[args.length - 1] as Node, "hbox colorbox") as HTMLElement;
        const bg = this.css(args.slice(0, -1));
        if (bg) el.style.backgroundColor = bg;
        this.g.useLengths(el, [ "fboxsep" ]);
        return [ el ];
    }

    // \fcolorbox{frame}{background}{text}
    // \fcolorbox[model]{frame specification}{background specification}{text}
    @Macro('H')
    @Args([["c-ml?", "c-spl", "c-spl"], ["c", "c"]], "hg")
    public fcolorbox(...args: any[]): Node[]
    {
        const el = this.g.create(Elements.inline, args[args.length - 1] as Node, "hbox fcolorbox") as HTMLElement;
        const [ border, bg ] = args.length === 4
            ? [ this.css([ args[0], args[1] ]), this.css([ args[0], args[2] ]) ]
            : [ this.css([ args[0] ]), this.css([ args[1] ]) ];
        if (border) el.style.borderColor = border;
        if (bg) el.style.backgroundColor = bg;
        this.g.useLengths(el, [ "fboxsep", "fboxrule" ]);
        return [ el ];
    }
}
