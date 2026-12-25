import { Core } from "./generator/core.ts"


// all units in TeX sp
const unitsSp = new Map<string, number>([
    ["sp", 1],
    ["pt", 65536],
    ["bp", 65536 * 72.27 / 72],        // 1 bp is the non-traditional pt
    ["pc", 65536 * 12],
    ["dd", 65536 * 1238 / 1157],
    ["cc", 65536 * 1238 / 1157 * 12],
    ["in", 65536 * 72.27],
    ["px", 65536 * 72.27 / 96],        // 1 px is 1/96 in
    ["mm", 65536 * 7227 / 2540],
    ["cm", 65536 * 7227 / 254]
])


/**
 * A number of sp written in pt the way TeX does it: with the fewest decimals, but at least one, that
 * TeX reads back as the same number of sp, e.g. 15.0pt, 0.4pt, or 1.00002pt for 65537sp.
*
 * @see: print_scaled, §103 TeX82, https://ftp.fau.de/ctan/info/knuth-pdf/tex/tex.pdf
 */
function printScaled(sp: number): string
{
    const unity = 65536;

    let s = Math.round(Math.abs(sp));
    let result = (sp < 0 && s ? "-" : "") + Math.floor(s / unity) + ".";

    s = 10 * (s % unity) + 5;
    let delta = 10;

    do {
        if (delta > unity)
            s += 32768 - 50000;            // round the last digit
        result += Math.floor(s / unity);
        s = 10 * (s % unity);
        delta *= 10;
    } while (s > delta);

    return result;
}


// This class manages lengths. A length is immutable.
// Internally, maximum precision is used by storing absolute lengths in sp.
export class Length
{
    #g: Core

    #value: number = 0
    #unit: string = ""


    // CTOR
    // TODO: if this class could throw exceptions instead of using g.error,
    // it wouldn't need the Generator, only precision for rounding
    constructor(g: Core, value: number, unit: string)
    {
        this.#g = g

        if (typeof value !== "number")
            g.error("Length CTOR: value needs to be a number!");

        // if not a relative or unknown unit, convert to sp
        if (unitsSp.has(unit)) {
            value = value * unitsSp.get(unit)!;
            unit = "sp";
        }

        this.#value = value;
        this.#unit = unit;
    }

    // length as string (converted to px if not relative), rounded to global precision
    get value(): string
    {
        if (this.#unit === "sp")
            return this.#g.round(this.#value / unitsSp.get("px")!) + "px";

        return this.#g.round(this.#value) + this.#unit;
    }

    /**
     * The length as \the shows it: in pt, like TeX, e.g. 15.0pt. A relative length is shown in its own unit, e.g.
     * 2.0em, because unlike TeX, LaTeX.js doesn't convert it to pt when it is set.
     */
    get print(): string
    {
        if (this.#unit === "sp")
            return printScaled(this.#value) + "pt";

        return printScaled(this.#value * 65536) + this.#unit;
    }

    // value in px (throw error if relative), rounded to global precision
    get px(): number
    {
        if (this.#unit === "sp")
            return this.#g.round(this.#value / unitsSp.get("px")!);

        return this.#g.error("Length.px() called on relative length!");
    }

    // unitless value, unless relative/unknown unit
    get pxpct(): string | number
    {
        if (this.#unit === "sp")
            return this.#g.round(this.#value / unitsSp.get("px")!);

        return this.#g.round(this.#value) + this.#unit;
    }

    get _value(): number
    {
        return this.#value
    }

    get unit(): string
    {
        return this.#unit;
    }


    /**
     * Compare this length to another length. This throws if the units are incompatible.
     * @returns -1, 0, 1 if this is smaller, equal, greater
     */
    cmp(l: Length): number
    {
        if (this.#unit !== l.unit)
            this.#g.error(`Length.cmp(): incompatible lengths! (${this.#unit} and ${l.unit})`);

        if (this.#value < l.#value) return -1;
        if (this.#value === l.#value) return 0;
        return 1;
    }

    /**
     * Check if this length is equal to another length. This doesn't throw an
     * error if the units are incompatible.
     * @see cmp
     * @returns true if this is equal to l
     */
    eq(l: Length): boolean
    {
        return this.#unit === l.unit && this.cmp(l) === 0;
    }

    // add another length to this length and return the new length
    add(l: Length): Length
    {
        if (this.#unit !== l.unit)
            this.#g.error(`Length.add(): incompatible lengths! (${this.#unit} and ${l.unit})`);

        return new Length(this.#g, this.#value + l.#value, this.#unit);
    }

    // subtract another length from this length and return the new length
    sub(l: Length): Length
    {
        if (this.#unit !== l.unit)
            this.#g.error(`Length.sub: incompatible lengths! (${this.#unit} and ${l.unit})`);

        return new Length(this.#g, this.#value - l.#value, this.#unit);
    }

    // multiply this length with a scalar
    mul(s: number): Length
    {
        return new Length(this.#g, this.#value * s, this.#unit);
    }

    // divide this length by a scalar
    div(s: number): Length
    {
        return new Length(this.#g, this.#value / s, this.#unit);
    }

    // return the arithmetic absolute length
    abs(): Length
    {
        return new Length(this.#g, Math.abs(this.#value), this.#unit);
    }

    // get the ratio of this length to another length
    ratio(l: Length): number
    {
        if (this.#unit !== l.unit)
            this.#g.error(`Length.ratio: incompatible lengths! (${this.#unit} and ${l.unit})`);

        return this.#value / l.#value;
    }

    // calculate the L2 norm of this and another length
    norm(l: Length): Length
    {
        if (this.#unit !== l.unit)
            this.#g.error(`Length.norm: incompatible lengths! (${this.#unit} and ${l.unit})`);

        return new Length(this.#g, Math.sqrt(this.#value ** 2 + l.#value ** 2), this.#unit);
    }

    static min(...args: Length[]): Length
    {
        if (!args.length)
            throw new Error("Length.min(): no arguments");
        return args.reduce((a, b) => (a.cmp(b) < 0 ? a : b), args[0]);
    }

    static max(...args: Length[]): Length
    {
        if (!args.length)
            throw new Error("Length.max(): no arguments");
        return args.reduce((a, b) => (a.cmp(b) > 0 ? a : b), args[0]);
    }
}

/**
 * A position vector (from origin to point)
 */
export class Vector
{
    #x: Length;
    #y: Length;

    // CTOR: x and y can be Lengths TODO: or unitless coordinates?
    constructor(x: Length, y: Length)
    {
        this.#x = x;
        this.#y = y;
    }

    get x(): Length
    {
        return this.#x;
    }

    get y(): Length
    {
        return this.#y;
    }

    add(v: Vector): Vector
    {
        return new Vector(this.#x.add(v.#x), this.#y.add(v.#y));
    }

    sub(v: Vector): Vector
    {
        return new Vector(this.#x.sub(v.#x), this.#y.sub(v.#y));
    }

    mul(s: number): Vector
    {
        return new Vector(this.#x.mul(s), this.#y.mul(s));
    }

    // calculate length of vector; returns an instance of Length
    norm(): Length
    {
        return this.#x.norm(this.#y);
    }

    // unit direction of dir as plain ratios (the components of a length-1 vector along dir);
    // a zero vector has no direction, so there is nothing sensible to return
    #direction(dir: Vector, method: string): [number, number]
    {
        if (this.#x.unit !== this.#y.unit || dir.#x.unit !== dir.#y.unit)
            throw new Error(`Vector.${method}: incompatible lengths! (${this.#x.unit}/${this.#y.unit} and ${dir.#x.unit}/${dir.#y.unit})`);

        const n = dir.norm()._value;

        if (n === 0)
            throw new Error(`Vector.${method}: zero vector has no direction; pass a direction explicitly`);

        return [dir.#x._value / n, dir.#y._value / n];
    }

    // shift the start point of the vector along its direction to shorten (l < 0) or lengthen (l > 0) the vector
    // and return another position vector that will point to the new start of the vector;
    // dir is the direction to shift along, needed if this is a zero vector
    shift_start(l: Length, dir: Vector = this): Vector
    {
        const [ux, uy] = this.#direction(dir, "shift_start");
        return new Vector(l.mul(-ux), l.mul(-uy));
    }

    // shift the end point of the vector along its direction to shorten (l < 0) or lengthen (l > 0) the vector;
    // dir is the direction to shift along, needed if this is a zero vector
    shift_end(l: Length, dir: Vector = this): Vector
    {
        const [ux, uy] = this.#direction(dir, "shift_end");
        return new Vector(this.#x.add(l.mul(ux)), this.#y.add(l.mul(uy)));
    }
}


/**
 * A color: its red, green and blue, each from 0 to 1
 */
export type RGB = readonly [ number, number, number ]
