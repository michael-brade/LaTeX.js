import { type Constructor } from "../util/mixin.ts"

import type { LengthsAPI } from "./lengths.ts"
import type { Length } from "../types.ts"


/** a paragraph (of text), see Generator.paragraph */
export interface Paragraph
{
    /** its classes, e.g. "noindent" */
    readonly classes: string

    /** the lengths at its start; undefined if it hasn't started yet */
    readonly lengths?: ReadonlyMap<string, Length>
}


export function Paragraphs<TBase extends Constructor<LengthsAPI>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and handles where paragraphs start and end.
     *
     * Like in TeX, a paragraph starts at its first horizontal material, i.e. its first output, or if a macro calls
     * leaveVmode(). Until then, the parser is in vertical mode.
     */
    abstract class ParagraphsMixin extends Base
    {
        /**
         * The current paragraph, or, in vertical mode, the next one. It is only created at its end, but it uses
         * \parindent and \parskip at its start.
         */
        paragraph: Paragraph = { classes: "" }


        override reset(): void
        {
            super.reset()
            this.break()
        }


        inVmode(): boolean
        {
            return !this.paragraph.lengths
        }

        // end the paragraph, if there is one (like \ifhmode\par\fi)
        enterVmode(): void
        {
            if (!this.inVmode())
                this.break()
        }

        // start the paragraph, if it hasn't started yet (like \leavevmode), with the given classes (e.g. "noindent")
        leaveVmode(classes: string = ""): void
        {
            if (this.inVmode())
                this.paragraph = { classes: classes + " " + this.paragraph.classes, lengths: this.currentLengths() }
        }

        // a paragraph break (\par): what follows is a new paragraph
        break(): void
        {
            this.paragraph = { classes: "" }
        }

        // the end of a list: without a paragraph break, the text that follows is still part of the paragraph before
        // the list, so it is not indented
        continue(): void
        {
            // this never overwrites data in paragraph: the \end of a list is the end of a vertical mode environment,
            // which is only parsed after enterVmode() (see the paragraph rule), so the paragraph hasn't started yet.
            // It has no lengths then, and its classes are those of break() or of another continue()
            // (\end{quote}\end{center}): leaveVmode() adds classes only when it starts the paragraph.
            //
            // Only an \end in an argument that ends an environment begun outside of it is parsed without enterVmode()
            // (see paragraph_with_linebreak), but end() reports that as an error.
            this.paragraph = { classes: "continue" }
        }
    }

    return ParagraphsMixin
}

export type ParagraphsAPI = InstanceType<ReturnType<typeof Paragraphs>>
