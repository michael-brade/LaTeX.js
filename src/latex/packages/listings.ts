import type { Generator } from '../../generator/generator.ts';
import { Macro, Args } from '../../macros.ts';
import type { MacroArgs, MacroMode } from '../../macros.ts';
import type { PackageOpts } from "../../options.ts";


// the code is shown as it is, like with verbatim: the options (language, style, ...) are ignored
export class Listings
{
    public g: Generator;

    // the lstlisting environment is handled by the parser, like verbatim
    public static args: Record<string, [MacroMode, ...MacroArgs]> = {
        lstlisting: [ "V" ],
    };

    constructor(generator: Generator, options?: PackageOpts)
    {
        this.g = generator;
    }

    // \lstset{key=value list}
    @Macro('HV')
    @Args('r')
    public lstset(_options: string): void {}
}
