import type { Generator } from '../../generator/generator.ts';
import { Macro, Args } from '../../macros.ts';
import type { PackageOpts } from "../../options.ts";


export class Url
{
    public g: Generator;

    constructor(generator: Generator, options?: PackageOpts)
    {
        this.g = generator;
    }

    @Macro('H')
    @Args('u')
    public url(url: string): any[]
    {
        return [this.g.createLink(url, this.g.createText(url))];
    }

    // the style of the URLs (tt, rm, sf, same) is ignored
    @Macro('HV')
    @Args('i')
    public urlstyle(_style: string): void {}
}
