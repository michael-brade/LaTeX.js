import type { Options } from "../options.ts"


/** a range in the source: offsets of its start and end (what peggy's range() returns) */
export interface SourceRange {
    start: number
    end: number
}


/**
 * Root of the generator class hierarchy: the infrastructure every mixin relies on, namely
 * options, error reporting, source location, unique ids, and the root of the reset() chain.
 *
 * The Generator itself is composed of this core plus the mixins, see generator.ts.
 *
 * Core options:
 *  - precision, used for rounding numbers to that many decimal places (default is 2)
 */
export abstract class Core
{
    // names without _ are the API for the grammar and macros, so every name starting
    // with _ is internal to the generator classes/mixins (TS doesn't allow protected in mixins)

    _options: Options
    _uid: number = 1


    constructor(options: Options)
    {
        this._options = options
    }

    // root of the reset chain: every mixin overrides reset() and calls super.reset();
    // reset keeps the options
    reset(): void
    {
        this._uid = 1
    }


    get options(): Options
    {
        return this._options
    }


    /// helpers

    nextId(): number
    {
        return this._uid++
    }

    round(num: number): number
    {
        const factor = Math.pow(10, this.options.precision ?? 2)
        return Math.round(num * factor) / factor
    }


    //// error handling

    _errorFn = (e: string): never => {
        console.error(e);
        throw new Error(e);
    }

    public setErrorFn(fn: (msg: string) => never): void
    {
        this._errorFn = fn;
    }

    // report an error
    public error(e: string): never
    {
        this._errorFn(e);
        throw new Error("illegal error function: it unexpectedly returned");
    }


    //// source position

    // set by the parser to its range(): the source range of the action currently executing; much cheaper
    // than peggy's location(), which also computes lines and columns
    _rangeFn = (): SourceRange => {
        this.error("range function not set!");
    }

    public setRangeFn(fn: () => SourceRange): void
    {
        this._rangeFn = fn;
    }

    // the source offset up to which the parser has consumed input for the current action
    public offset(): number
    {
        return this._rangeFn().end;
    }
}
