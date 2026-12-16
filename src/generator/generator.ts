import { Core } from "./core.ts"
import { MacroManagement } from "./macro-management.ts"
import { Groups } from "./groups.ts"
import { Expansion } from "./expansion.ts"
import { Counters } from "./counters.ts"
import { Lengths } from "./lengths.ts"
import { Paragraphs } from "./paragraphs.ts"
import { Attributes } from "./attributes.ts"
import { Primitives } from "./primitives.ts"
import { References } from "./references.ts"
import { Environments } from "./environments.ts"
import { Tables, type Table } from "./tables.ts"
import { Floats } from "./floats.ts"
import { DocumentInfo } from "./document-info.ts"

import type { Options } from "../options.ts"
import type { Length, Vector } from "../types.ts"

import type { ElementKind } from "./elements.ts"

export { Elements, isListElementKind, isElementKind, type ElementKind } from "./elements.ts"


/**
 * The generator: the contract between the parser (and the macros) and any concrete generator,
 * like HtmlGenerator, or a future TextGenerator or MarkdownGenerator.
 *
 * It is composed of the Core and the format-independent mixins, each handling one part of the
 * document state; a mixin may depend on the ones before it (e.g. Lengths needs Groups).
 *
 * Everything that depends on the output format is declared abstract here and has
 * to be implemented by a concrete generator.
 *
 * Generator options:
 *  - CustomMacros
 *
 * @typeParam TNode the type of the output nodes, e.g. DOM `Node` for HTML
 */
export abstract class Generator<TNode = unknown> extends
    DocumentInfo(
    Floats(
    Tables(
    Environments(
    References(
    Primitives(
    Attributes(
    Paragraphs(
    Lengths(
    Counters(
    Expansion(
    Groups(
    MacroManagement(
        Core
    )))))))))))))
{
    constructor(options: Options)
    {
        super(options)
        this._manager.setGenerator(this)
    }

    // after all mixins have reset their state: reload the macros, which initialize their counters, lengths, etc.
    override reset(): void
    {
        super.reset()

        this._manager.reset()
        this._manager.loadFormat()

        if (this.options.CustomMacros)
            this._manager.setCustomMacros(this.options.CustomMacros)
    }


    // the cells of a table hold the nodes of this generator
    override endTable(): Table<TNode>
    {
        return super.endTable() as Table<TNode>
    }


    //// node creation

    /**
     * Create an element of the given kind.
     *
     * @param kind the generic kind of element
     * @param children the content of the element
     * @param classes additional (space separated) classes of the element;
     *                TODO: right now kind of HTML specific
     * @param lengths the lengths at the start of the element (see currentLengths()), if LaTeX uses them there
     *                but the element is created later: a paragraph, which is created at its end, uses \parindent
     *                and \parskip at its start, and a list item \itemsep and \labelsep at its \item
     */
    abstract create(kind: ElementKind, children?: TNode | TNode[] | null, classes?: string,
                    lengths?: ReadonlyMap<string, Length>): TNode

    /**
     * The node uses the current values of the given lengths, e.g. \fbox uses \fboxsep and \fboxrule. Their
     * defaults are part of the output (like the stylesheets), so this only has to apply the lengths that were
     * changed in the document (see changedLengths()).
     */
    abstract useLengths(node: TNode, names: readonly string[]): void

    // can content be added to the node?
    abstract override isContainer(node: TNode): boolean

    // add the content to the node
    abstract override append(node: TNode, content: TNode[]): void

    // is the node vertical space between paragraphs (\vspace etc. in vertical mode)?
    abstract override isVSpace(node: TNode): boolean

    // give the node an id that can be linked to
    abstract setId(node: TNode, id: string): void


    // create a text node that has font attributes set and allows for hyphenation
    abstract override createText(t: string | String): TNode | undefined

    // create verbatim text (\verb): typewriter font, no hyphenation, and of the
    // current font attributes only the size
    abstract createVerbatim(t: string): TNode

    // create a fragment; arguments may be Node(s) and/or arrays of Node(s)
    abstract override createFragment(...args: (TNode | TNode[])[]): TNode | undefined

    // width and height are CSS lengths; without them, the image keeps its own size
    abstract createImage(width: string | undefined, height: string | undefined, url: string): TNode
    abstract createPicture(size: Vector, content: any, offset?: Vector): TNode

    // create a link to the given URL; without URL, create a link that doesn't lead anywhere
    abstract createLink(url?: string, children?: TNode | TNode[] | null): TNode

    // create a container that typesets its content in the given number of columns
    abstract createMulticols(cols: number): TNode

    // create a table from its rows and cells, see Tables
    abstract createTable(table: Table<TNode>): TNode

    // create the box of a minipage around its paragraphs, with the classes and style of a parbox
    abstract createMinipage(classes: string, style: string, content: unknown[]): TNode

    // create \hfill, \hrulefill or \dotfill
    abstract createFill(kind: "hfill" | "hrulefill" | "dotfill"): TNode

    // create a \rule: a filled box, raised by raise
    abstract createRule(width: Length, height: Length, raise?: Length): TNode

    abstract createDocument(fs: unknown): void


    // vertical space: in vertical mode between paragraphs, in horizontal mode after the current line
    abstract createVSpaceSkip(skip: "smallskip" | "medskip" | "bigskip"): TNode
    abstract createVSpace(length: Length): TNode
    abstract createBreakSpace(length: Length): TNode
    abstract createHSpace(length: Length): TNode

    abstract parseMath(math: string, display: boolean): TNode
}
