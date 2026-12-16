import type { HtmlGenerator } from '../../generator/html/generator.ts';
import { Elements } from '../../generator/generator.ts';
import { Macro, Args } from '../../macros.ts';
import type { PackageOpts } from "../../options.ts";

import { beginTrivlistItem, newTheorem, normalfont, theoremHead, theoremStyles, type TheoremStyle } from '../theorems.ts';


// the head of a proof: "Proof." in italics
const proofStyle: TheoremStyle = {
    headfont: g => g.setFontShape("it"),
    headpunct: ".",
    bodyfont: normalfont
};


// the state of a proof environment: was the QED symbol placed with \qedhere?
interface Proof
{
    qed: boolean
}


export class Amsthm
{
    public g: HtmlGenerator;

    // the style of the theorems defined from now on (\theoremstyle)
    private _style = "plain";

    // the proofs that are not ended yet, innermost last
    private readonly _proofs: Proof[] = [];

    constructor(generator: HtmlGenerator, options?: PackageOpts)
    {
        this.g = generator;
    }


    // \newtheorem*{env}{name} defines a theorem without a number; otherwise like the kernel's \newtheorem,
    // but in the current style
    @Macro("HV")
    @Args("s", "i", "i?", "g", "i?")
    newtheorem(star: boolean, env: string, counter: string | undefined, name: Node, within?: string): void
    {
        newTheorem(this.g, theoremStyles[this._style], env, star ? null : counter, name, counter ? undefined : within);
    }

    // plain (the default), definition, or remark
    @Macro("HV")
    @Args("i")
    theoremstyle(style: string): void
    {
        if (!["plain", "definition", "remark"].includes(style))
            this.g.error(`theorem style ${style} undefined`);

        this._style = style;
    }


    // proof

    proofname()     { return [ "Proof" ]; }

    // \openbox
    qedsymbol()     { return [ "□" ]; }

    // the QED symbol at the end of the line
    @Macro("H")
    qed()           { return [ this.g.create(Elements.inline, this.g.macro("qedsymbol"), "qed") ]; }

    // put the QED symbol here instead of at the end of the proof
    @Macro("H")
    qedhere()
    {
        const proof = this._proofs.at(-1);
        if (proof)
            proof.qed = true;

        return this.qed();
    }

    // \begin{proof}[name]: "Proof." in italics, the QED symbol at the end of the last paragraph
    @Macro("V")
    @Args("o?")
    proof(name?: Node)
    {
        const proof: Proof = { qed: false };
        this._proofs.push(proof);

        if (!name) {
            // without attributes, the head gets them
            this.g.enterGroup();
            name = this.g.createFragment(this.g.macro("proofname")) as Node;
            this.g.exitGroup();
        }

        const head = theoremHead(this.g, proofStyle, name);

        beginTrivlistItem(this.g, "proof", head, undefined, content => {
            if (proof.qed)
                return;

            const last = content.at(-1);
            if (last instanceof window.HTMLElement && /^p(-latex)?$/i.test(last.nodeName))
                last.append(...this.qed());
            else
                content.push(this.g.create(Elements.block, this.qed()));
        });

        proofStyle.bodyfont(this.g);
    }

    endproof()
    {
        this._proofs.pop();
        this.g.continue();
    }
}
