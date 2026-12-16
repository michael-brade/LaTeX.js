import type { Generator } from '../../generator/generator.ts';
import { Macro, Args } from '../../macros.ts';
import type { PackageOpts } from "../../options.ts";


// the page layout of geometry is not applied yet: its options and \geometry are accepted and ignored
export class Geometry
{
    public g: Generator;

    constructor(generator: Generator, options?: PackageOpts)
    {
        this.g = generator;
    }

    // \geometry{key=value list}
    @Macro('HV')
    @Args('r')
    public geometry(_options: string): void {}

    // \newgeometry{key=value list} and \restoregeometry change the layout of the following pages
    @Macro('HV')
    @Args('r')
    public newgeometry(_options: string): void {}

    @Macro('HV')
    public restoregeometry(): void {}
}
