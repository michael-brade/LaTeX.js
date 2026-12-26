import type { Generator } from '../../generator/generator.ts';
import type { SpacedRule } from '../../generator/tables.ts';
import { Macro, Args } from '../../macros.ts';
import type { PackageOpts } from "../../options.ts";
import { Length } from "../../types.ts"


// the lengths of the package, in em of \normalsize; an ex of Computer Modern is .430554em
const ex = 0.430554;

const lengths = {
    heavyrulewidth: .08,
    lightrulewidth: .05,
    cmidrulewidth:  .03,
    cmidrulekern:   .5,
    abovetopsep:    0,
    aboverulesep:   .4 * ex,
    belowrulesep:   .65 * ex,
    belowbottomsep: 0,
    defaultaddspace: .5
};


// booktabs: rules of different widths, with space around them
//
// Between a rule and one that directly follows it, there is \doublerulesep instead of the space below and above them,
// and an \addlinespace next to a rule replaces the space of the rule there.
export class Booktabs
{
    public g: Generator;

    // the last rule (or \addlinespace) that was added to a table, and how it goes together with the next one
    _last?: { rule: SpacedRule, kind: "rule" | "cmidrule" | "fixed" };

    constructor(generator: Generator, options?: PackageOpts)
    {
        this.g = generator;

        // a package may be loaded twice
        if (generator.hasLength("heavyrulewidth"))
            return;

        for (const [ name, em ] of Object.entries(lengths)) {
            generator.newLength(name);
            generator.setLength(name, new Length(generator, em * generator.sizeOption.fontSizes.normalsize, "pt"));
        }

        generator.newLength("cmidrulesep");
        generator.setLength("cmidrulesep", generator.length("doublerulesep"));
    }


    // \toprule[width], \midrule[width], \bottomrule[width]

    @Macro("HV")
    @Args("l?")
    public toprule(width?: Length): void
    {
        this._rule("\\toprule", "rule", width, "heavyrulewidth", "abovetopsep", "belowrulesep");
    }

    @Macro("HV")
    @Args("l?")
    public midrule(width?: Length): void
    {
        this._rule("\\midrule", "rule", width, "lightrulewidth", "aboverulesep", "belowrulesep");
    }

    @Macro("HV")
    @Args("l?")
    public bottomrule(width?: Length): void
    {
        this._rule("\\bottomrule", "rule", width, "heavyrulewidth", "aboverulesep", "belowbottomsep");
    }


    // \cmidrule[width](trim){i-j}: a rule under the columns i to j, with its ends shortened by \cmidrulekern or the
    // given length; consecutive ones are on the same line
    @Macro("HV")
    @Args("l?", "trim?", "k")
    public cmidrule(width: Length | undefined, trim: { l?: Length | true, r?: Length | true } | undefined, columns: string): void
    {
        const by = "\\cmidrule";
        const kern = (side?: Length | true) => side === true ? this.g.length("cmidrulekern") : side;
        const part = { ...this.g.ruleColumns(columns, by), trimLeft: kern(trim?.l), trimRight: kern(trim?.r) };

        const last = this._lastRule(by);

        if (last?.kind === "cmidrule") {
            last.rule.parts!.push({ ...part, width: width ?? this.g.length("cmidrulewidth") });
            return;
        }

        this._rule(by, "cmidrule", width, "cmidrulewidth", "aboverulesep", "belowrulesep").parts = [ part ];
    }

    // between two \cmidrules: the next one is on a line of its own
    @Macro("HV")
    public morecmidrules(): void
    {
        const last = this._lastRule("\\morecmidrules");

        if (last?.kind === "cmidrule") {
            last.rule.below = this.g.length("cmidrulesep");
            last.kind = "fixed";
        }
    }


    // \specialrule{width}{above}{below}
    @Macro("HV")
    @Args("l", "l", "l")
    public specialrule(width: Length, above: Length, below: Length): void
    {
        const last = this._lastRule("\\specialrule");

        if (last?.kind === "rule")
            last.rule.below = undefined;

        this._add("\\specialrule", "fixed", { width, above, below });
    }

    // \addlinespace[space]
    @Macro("HV")
    @Args("l?")
    public addlinespace(space: Length = this.g.length("defaultaddspace")): void
    {
        const last = this._lastRule("\\addlinespace");

        if (last && last.rule.width)
            last.rule.below = undefined;

        this._add("\\addlinespace", "fixed", { above: space });
    }


    _rule(by: string, kind: "rule" | "cmidrule", width: Length | undefined, defaultWidth: string, above: string, below: string): SpacedRule
    {
        const last = this._lastRule(by);
        const rule: SpacedRule = { width: width ?? this.g.length(defaultWidth), below: this.g.length(below) };

        if (last?.kind === "rule") {
            last.rule.below = undefined;
            rule.above = this.g.length("doublerulesep");
        } else if (last?.kind !== "fixed") {
            rule.above = this.g.length(above);
        }

        return this._add(by, kind, rule);
    }

    _add(by: string, kind: "rule" | "cmidrule" | "fixed", rule: SpacedRule): SpacedRule
    {
        this.g.rulesHere(by).push(rule);
        this._last = { rule, kind };
        return rule;
    }

    // what was added last, if it is right above what is added now
    _lastRule(by: string): Booktabs["_last"]
    {
        return this.g.rulesHere(by).at(-1) === this._last?.rule ? this._last : undefined;
    }
}
