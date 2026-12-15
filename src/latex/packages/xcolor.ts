import type { Generator } from '../../generator/generator.ts';
import { Macro, Args } from '../../macros.ts';
import type { PackageOpts } from "../../options.ts";
import type { RGB } from "../../types.ts";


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

function hsbToRgb(h: number, s: number, b: number): RGB
{
    const i = Math.floor(h * 6) % 6, f = h * 6 - Math.floor(h * 6);
    const p = b * (1 - s), q = b * (1 - f * s), t = b * (1 - (1 - f) * s);
    return ([[b, t, p], [q, b, p], [p, b, t], [p, q, b], [t, p, b], [b, p, q]] as RGB[])[i];
}

export class XColor
{
    public g: Generator;
    private options?: PackageOpts

    // the defined colors
    public colors = new Map<string, ColorData>(
        Object.entries(baseColors).map(([ name, rgb ]) => [ name, { rgb: [ ...rgb ] } ])
    );

    // CTOR
    constructor(generator: Generator, options?: PackageOpts)
    {
        this.g = generator;
        this.options = options;

        if (!this.options)
            return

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

                // predefined colors
                case "dvipsnames":
                case "dvipsnames*":
                case "svgnames":
                case "svgnames*":
                case "x11names":
                case "x11names*":
                    break;

                default:
                    break;
            }
        }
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
    public definecolor(type: string | undefined, name: string, models: ColorModels, colorspec: any[]): void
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

    // the RGB of a color in one model, or undefined if unknown
    private specToRgb(model: string, spec: any): RGB | undefined
    {
        const v: number[] = Array.isArray(spec) ? spec.map(Number) : [];
        switch (model) {
            case "rgb":  return v.length === 3 ? [ v[0], v[1], v[2] ] : undefined;
            case "RGB":  return v.length === 3 ? [ v[0] / 255, v[1] / 255, v[2] / 255 ] : undefined;
            case "gray": return v.length === 1 ? [ v[0], v[0], v[0] ] : undefined;
            case "Gray": return v.length === 1 ? [ v[0] / 15, v[0] / 15, v[0] / 15 ] : undefined;
            case "cmy":  return v.length === 3 ? [ 1 - v[0], 1 - v[1], 1 - v[2] ] : undefined;
            case "cmyk": return v.length === 4 ? [ (1 - v[0]) * (1 - v[3]), (1 - v[1]) * (1 - v[3]), (1 - v[2]) * (1 - v[3]) ] : undefined;
            case "hsb":  return v.length === 3 ? hsbToRgb(v[0], v[1], v[2]) : undefined;
            case "HSB":  return v.length === 3 ? hsbToRgb(v[0] / 240, v[1] / 240, v[2] / 240) : undefined;
            case "HTML": {
                const hex = String(Array.isArray(spec) ? spec[0] : spec).padStart(6, "0");
                return /^[0-9a-f]{6}$/i.test(hex)
                    ? [ 0, 2, 4 ].map(i => parseInt(hex.substring(i, i + 2), 16) / 255) as RGB
                    : undefined;
            }
            case "named": return this.nameToRgb(String(Array.isArray(spec) ? spec[0] : spec));
            default: return undefined;
        }
    }

    private nameToRgb(name: string): RGB | undefined
    {
        const data = this.colors.get(name);
        if (data)
            for (const model of Object.keys(data)) {
                const rgb = this.specToRgb(model, data[model]);
                if (rgb) return rgb;
            }
        return baseColors[name];
    }

    // the RGB of a color expression like red, -red, red!30, red!30!blue!50!green, or undefined
    private exprToRgb(expr: string): RGB | undefined
    {
        const m = /^(-*)([^!]+)((?:![^!]+)*?)(?:!!.*)?$/.exec(expr.trim());
        if (!m) return undefined;
        let rgb = this.nameToRgb(m[2]);
        const parts = m[3].split("!").slice(1);
        for (let i = 0; rgb && i < parts.length; i += 2) {
            const pct = Math.min(Math.max(Number(parts[i]), 0), 100) / 100;
            const other = i + 1 < parts.length ? this.nameToRgb(parts[i + 1]) : baseColors.white;
            if (Number.isNaN(pct) || !other) return undefined;
            rgb = rgb.map((c, k) => pct * c + (1 - pct) * other[k]) as RGB;
        }
        // an odd number of minus signs gives the complement
        if (rgb && m[1].length % 2) rgb = rgb.map(c => 1 - c) as RGB;
        return rgb;
    }

    // the CSS of a color given as an expression, or as a model list and a spec list
    private css(args: any[]): string | undefined
    {
        let rgb: RGB | undefined;
        if (typeof args[0] === "string")
            rgb = this.exprToRgb(args[0]);
        else if (!args[0] && args[1]?.length === 1 && typeof args[1][0] === "string")
            rgb = this.exprToRgb(args[1][0]);        // a plain name is also a spec list
        else if (args[0] && args[1])
            (args[0] as ColorModels | undefined)?.models.find((model, i) => rgb = this.specToRgb(model, args[1][i]));
        return rgb && "rgb(" + rgb.map(c => Math.round(Math.min(Math.max(c, 0), 1) * 255)).join(", ") + ")";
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
