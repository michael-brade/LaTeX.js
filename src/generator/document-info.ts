import { type Constructor } from "../util/mixin.ts"

import { Core } from "./core.ts"
import type { PackageOpts } from "../options.ts"
import { sizeOption, type SizeOption } from "../latex/documentclasses/size.ts"


export function DocumentInfo<TBase extends Constructor<Core>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and holds the document metadata: document class,
     * title, author, date.
     */
    abstract class DocumentInfoMixin extends Base
    {
        // initially undefined - the default class to load is in the generator options
        // then set by \documentclass: the name of the documentclass and its options,
        // which are used later again when loading packages
        documentClass?: { name: string, options: PackageOpts }

        // the size option of the documentclass (10pt, 11pt, 12pt, or others, scaled): its font sizes and lengths, and
        // the standard size option of the stylesheet with the defaults; set by the documentclass
        sizeOption: { standard: 10 | 11 | 12, size: SizeOption } = sizeOption(10)

        // set by \title, \author, \date; these are output nodes, used by \maketitle
        _title?: unknown
        _author?: unknown
        _date?: unknown

        /** once \maketitle is called, the title is set as documentTitle (plain text) */
        documentTitle: string = "untitled"


        override reset(): void
        {
            super.reset()

            this.documentClass = undefined
            this.sizeOption = sizeOption(10)
            this.documentTitle = "untitled"
            this._title = this._author = this._date = undefined
        }


        // output-specific: the plain text content of an output node
        abstract plainText(node: unknown): string

        // usually called by the \maketitle macro
        makeDocumentTitle(): void
        {
            this.documentTitle = this.plainText(this._title) || "untitled"
        }
    }

    return DocumentInfoMixin
}
