import type { Generator } from '../../generator/generator.ts';
import { Macro, Args } from '../../macros.ts';
import type { PackageOpts } from "../../options.ts";


// the quotes are the English ones: the language of the document is not known
export class Csquotes
{
    public g: Generator;

    constructor(generator: Generator, options?: PackageOpts)
    {
        this.g = generator;

        // the nesting level of the quotes: odd levels get the outer quotes, even levels the inner ones
        this.g.newCounter("csq@qlevel");
    }

    /**
     * \enquote{text} puts the text in quotes; nested, it alternates between the outer and the inner quotes.
     * \enquote*{text} skips the outer quotes.
     *
     * Declared "s X g", so it is called twice: first before the text is parsed, to enter the level of the
     * quotes; then with the parsed text, to put the quotes around it and leave that level.
     */
    @Macro('H')
    @Args('s', 'X', 'g')
    public enquote(...args: unknown[]): unknown[] | undefined
    {
        const star = args[0] as boolean;
        const levels = star ? 2 : 1;

        if (args.length === 1) {
            this.g.setCounter("csq@qlevel", this.g.counter("csq@qlevel") + levels);
            return;
        }

        const inner = this.g.counter("csq@qlevel") % 2 === 0;
        this.g.setCounter("csq@qlevel", this.g.counter("csq@qlevel") - levels);

        return [
            this.g.symbol(inner ? "textquoteleft" : "textquotedblleft"),
            args[1],
            this.g.symbol(inner ? "textquoteright" : "textquotedblright")
        ];
    }
}
