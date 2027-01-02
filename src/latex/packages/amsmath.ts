import type { Generator } from '../../generator/generator.ts';
import { Macro, Args } from '../../macros.ts';
import type { PackageOpts } from "../../options.ts";


// the environments; the macros of amsmath in math mode are built into KaTeX
//
// KaTeX has no flalign and multline
export class Amsmath
{
    public g: Generator;

    constructor(generator: Generator, options?: PackageOpts)
    {
        this.g = generator;

        this.g.newMathEnvironment("equation*", {});

        for (const name of [ "align", "alignat", "gather" ]) {
            this.g.newMathEnvironment(name, { rows: name + "*", numbered: true });
            this.g.newMathEnvironment(name + "*", { rows: name + "*" });
        }
    }

    // \eqref{label}: the number of an equation in parentheses
    @Macro("H")
    @Args("r")
    public eqref(label: string): any[]
    {
        return [ "(", this.g.ref(label), ")" ];
    }

    // \numberwithin{counter}{parent}
    @Macro("HV")
    @Args("i", "i")
    public numberwithin(c: string, parent: string): void
    {
        this.g.addToReset(c, parent);
        this.g.newcommand("the" + c, () => [ ...this.g.macro("the" + parent), ".", this.g.arabic(this.g.counter(c)) ]);
    }
}
