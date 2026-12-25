import { type Constructor } from "../util/mixin.ts"

import { Core } from "./core.ts"


/**
 * A margin paragraph.
 *
 * It holds its content, and the id that links it to its position in the text
 */
export interface MarginPar<TNode = unknown>
{
    id: number
    content: TNode
}

/**
 * A footnote.
 *
 * It holds its mark (as \thefootnote shows it) and its content, and the id that links it to its mark in the text;
 * if there is no mark in the text (\footnotetext without \footnotemark), it can't link back
 */
export interface Footnote<TNode = unknown>
{
    id: number
    mark?: TNode
    content: TNode
    backlink: boolean
}


export function Floats<TBase extends Constructor<Core>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and collects the material that is not output where it
     * appears in the text, but placed by the concrete generator elsewhere: margin paragraphs and
     * footnotes (and later figures, tables).
     */
    abstract class FloatsMixin extends Base
    {
        marginPars: MarginPar[] = []

        footnotes: Footnote[] = []

        // the footnotes of \thanks: they are added to the footnotes by \maketitle
        _thanks: Footnote[] = []

        // the footnotes whose text is being parsed, innermost last: their number, and their place in the footnotes;
        // the text can change the footnote counter, and contain other footnotes, which come after it
        _openFootnotes: { n: number, index: number }[] = []

        // footnote number -> id of the last \footnotemark with that number, for the \footnotetext that follows
        _footnoteMarks = new Map<number, number>()


        override reset(): void
        {
            super.reset()
            this.marginPars = []
            this.footnotes = []
            this._thanks = []
            this._openFootnotes = []
            this._footnoteMarks.clear()
        }


        //// output-specific, implemented by the concrete generator

        // create the (empty) node that marks the position of the margin paragraph with the given id
        abstract createMarginParRef(id: number): unknown

        // create the mark of the footnote with the given id in the text, linking to the footnote
        abstract createFootnoteMark(id: number, mark: unknown): unknown


        // store the content, return the node marking its position in the text
        marginpar(content: unknown): unknown
        {
            const id = this.nextId()
            this.marginPars.push({ id, content })
            return this.createMarginParRef(id)
        }



        // a mark of footnote number n in the text: returns its id, which the \footnotetext that follows will link to
        footnoteMark(n: number): number
        {
            const id = this.nextId()
            this._footnoteMarks.set(n, id)
            return id
        }

        // called before the text of footnote number n is parsed
        beginFootnote(n: number, thanks: boolean = false): void
        {
            this._openFootnotes.push({ n, index: (thanks ? this._thanks : this.footnotes).length })
        }

        // the number of the innermost footnote whose text is being parsed
        openFootnote(): number
        {
            return this._openFootnotes.at(-1)!.n
        }

        // store the text of the innermost footnote, linked to the last mark with its number if there is one;
        // returns the id of the footnote
        endFootnote(mark: unknown, content: unknown, thanks: boolean = false): number
        {
            const { n, index } = this._openFootnotes.pop()!
            const markId = this._footnoteMarks.get(n)
            this._footnoteMarks.delete(n)

            const id = markId ?? this.nextId()
            const footnotes = thanks ? this._thanks : this.footnotes
            footnotes.splice(index, 0, { id, mark, content, backlink: markId !== undefined })

            return id
        }

        // \maketitle: output the footnotes of \thanks
        makeThanks(): void
        {
            this.footnotes.push(...this._thanks)
            this._thanks = []
        }
    }

    return FloatsMixin
}
