import type { Generator } from '../../generator/generator.ts';
import { Macro, Args } from '../../macros.ts';
import type { PackageOpts } from "../../options.ts";
import type { Length } from "../../types.ts"


export class Multirow
{
    public g: Generator;

    constructor(generator: Generator, options?: PackageOpts)
    {
        this.g = generator;
    }


    // \multirow[pos]{rows}[bigstruts]{width}[vmove]{text}
    //   pos:   t, c (default) or b
    //   rows:  negative if they are above this one
    //   width: a length, * for the natural width of the text, = for the width of the column
    // The corrections bigstruts and vmove are not needed: the browser knows the height of the rows.
    @Macro("H")
    @Args("i?", "n", "n?", "w", "l?", "g")
    public multirow(pos: string | undefined, rows: number, _struts: number | undefined, width: Length | "*" | "=", _vmove: Length | undefined, text: unknown): unknown[]
    {
        pos ??= "c";

        if (pos !== "t" && pos !== "c" && pos !== "b")
            this.g.error(`unknown position: ${pos}`);

        this.g.multirow({ pos, rows, width: typeof width === "string" ? undefined : width });

        return [ text ];
    }
}
