import type { Generator } from '../../generator/generator.ts';
import type { PackageOpts } from "../../options.ts";
import { Length } from "../../types.ts"


// parskip: paragraphs without indentation, separated by half a line instead (\parskip is .5\baselineskip, which
// is 1.2 times the font size of the class); a \setlength after \usepackage{parskip} still wins
export class Parskip
{
    constructor(generator: Generator, options?: PackageOpts)
    {
        generator.setLength("parindent", new Length(generator, 0, "pt"));
        generator.setLength("parskip", new Length(generator, generator.sizeOption.fontSizes.normalsize * 0.6, "pt"));
    }
}
