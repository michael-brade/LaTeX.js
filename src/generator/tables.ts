import { type Constructor } from "../util/mixin.ts"

import type { Alignment, AttributesAPI } from "./attributes.ts"
import type { EnvironmentsAPI, Level } from "./environments.ts"
import type { ExpansionAPI } from "./expansion.ts"
import type { StackItem } from "./groups.ts"
import type { Paragraph, ParagraphsAPI } from "./paragraphs.ts"
import type { Length } from "../types.ts"


/** how the cells of a column are typeset: left-aligned, centered, right-aligned, or as paragraphs of a width */
export type ColumnAlign = "l" | "c" | "r" | "p"

/** additional space between columns (\extracolsep): a length, or as much as there is (\fill) */
export type ColumnSkip = Length | "fill"

/**
 * An item of a column specification, as the parser returns it:
 *  - "column": l, c, r, or p{width}
 *  - "rule":   |
 *  - "sep":    @{content}; skip is the length of an \extracolsep in it
 */
export type ColumnSpec<TNode = unknown> =
    | { type: "column", align: ColumnAlign, width?: Length }
    | { type: "rule" }
    | { type: "sep", content?: TNode, skip?: ColumnSkip }


/** a horizontal rule: \hline, \cline over the columns first to last (counted from 0), or one with its own width and space */
export type Rule = "hline" | { first: number, last: number } | SpacedRule

/**
 * A horizontal rule of a given width with space above and below it, like those of the booktabs package; only space
 * if it has no width.
 */
export interface SpacedRule
{
    width?: Length
    above?: Length
    below?: Length
    /** the parts of the rule, if it is not over all columns */
    parts?: RulePart[]
}

/** a part of a rule, over the columns first to last (counted from 0), possibly shortened at its ends */
export interface RulePart
{
    first: number
    last: number
    /** the width of this part, if it differs from the one of the rule */
    width?: Length
    trimLeft?: Length
    trimRight?: Length
}

/** what is at the side of a column: a vertical rule, or the text of an @-expression */
export type Separator<TNode = unknown> = { rule: true } | { text: TNode }


export interface Column<TNode = unknown>
{
    align: ColumnAlign
    /** the width of a p column */
    width?: Length

    /** what is left of the column: only the first column of a specification has that */
    before: Separator<TNode>[]
    /** what is right of the column */
    after: Separator<TNode>[]

    /** is there space (\tabcolsep) left and right of the cells? An @-expression next to the column replaces it. */
    sepBefore: boolean
    sepAfter: boolean

    /** \extracolsep: additional space between this column and the next one */
    skip?: ColumnSkip
}


export interface Cell<TNode = unknown>
{
    /** how the cell is typeset: the column it is in, or what \multicolumn specified instead */
    column: Column<TNode>
    /** the number of columns the cell takes */
    span: number
    /** \multicolumn: the cell replaces the columns it takes, with their separators */
    multicolumn: boolean

    content: TNode[]
    /** the alignment that was declared in the cell, e.g. with \centering */
    align: Alignment
}


export interface Row<TNode = unknown>
{
    /** the rules above the row */
    rules: Rule[]
    /** a row may have fewer cells than the table has columns */
    cells: Cell<TNode>[]
    /** additional space below the row: \\[space] */
    space?: Length
}

export interface TableOptions
{
    /** what is aligned with the line the table is in: its top row (t), its bottom row (b), or its center */
    pos?: "t" | "b" | "c"
    /** the width of the table, if it is not its natural width (tabular*) */
    width?: Length
    /** the factor by which the height of the rows is stretched (\arraystretch) */
    stretch?: number
}

/**
 * A table, complete.
 * This is what a concrete generator turns into output, see Generator.createTable()
 */
export interface Table<TNode = unknown> extends TableOptions
{
    columns: Column<TNode>[]
    rows: Row<TNode>[]
    /** the rules below the last row */
    rules: Rule[]
}


/** a table that is not ended yet */
export interface OpenTable
{
    table: Table
    /** the environment of the table, for error messages; undefined if it was not begun by an environment */
    env?: string

    /** the current row and cell; the cell is a group, and a level of the output */
    row: Row
    cell: Cell
    group: StackItem
    level: Level

    /** the paragraph that the table is in, as it was when the table began: the cells may change the current one */
    paragraph: Paragraph

    /**
     * the source that the table is in, as a depth of expansion: where it began, and once that source ends, the
     * source around it (see cellsFollow())
     */
    source: number
    /** the parser is parsing the cells of the table (rule cells) in the source at this depth of expansion */
    loop?: number

    ended: boolean
}


// Turn a column specification into columns: each separator belongs to the column left of it, the ones before
// the first column belong to that one.
function columns(spec: ColumnSpec[]): Column[]
{
    const cols: Column[] = []

    let before: Separator[] = []
    let skip: ColumnSkip | undefined
    let prev: ColumnSpec["type"] | undefined

    for (const item of spec) {
        const last = cols.at(-1)

        switch (item.type) {
            case "column":
                // TeX: the glue between two columns is the one in effect at the end of the first one
                if (last)
                    last.skip = skip

                cols.push({ align: item.align, width: item.width, before, after: [], sepBefore: prev !== "sep", sepAfter: true })
                before = []
                break

            case "rule":
                (last?.after ?? before).push({ rule: true })
                break

            case "sep":
                if (item.content != undefined)
                    (last?.after ?? before).push({ text: item.content })

                if (last && prev === "column")
                    last.sepAfter = false

                skip = item.skip ?? skip
                break
        }

        prev = item.type
    }

    return cols
}


export function Tables<TBase extends Constructor<
        ExpansionAPI &
        ParagraphsAPI &
        AttributesAPI &
        EnvironmentsAPI
    >>(Base: TBase)
{
    /**
     * This mixin is part of the generator and handles tables (tabular): their rows and cells.
     *
     * Like the items of a list, the cells are not known as a whole: the table begins, & ends a cell and begins
     * the next one, \\ ends a row, and the table ends - each of them possibly in a different macro. So a cell is
     * a group (declarations in it are local to it) and a level of the output (see Environments): what the parser
     * creates in a cell is added to it with emit(). When the table ends, it is a Table, for the concrete
     * generator to create its output from.
     *
     * A table is not a vertical mode environment, though: it is part of a paragraph. So the parser has to
     * parse its content in a way that adds it to the cells, see cellsFollow().
     */
    abstract class TablesMixin extends Base
    {
        // the tables that are not ended yet, innermost last
        _tables: OpenTable[] = []


        override reset(): void
        {
            super.reset()
            this._tables = []
        }


        ////////////////////////////
        //// API for the macros ////
        ////////////////////////////


        /**
         * Begin a table, in the current group, with the given columns. To be called by the macro that begins the
         * table, usually the one of an environment (\tabular); endTable() ends it.
         *
         * A table is part of a paragraph: like in LaTeX (\leavevmode), it starts one if there is none yet.
         */
        beginTable(spec: ColumnSpec[], options: TableOptions = {}): void
        {
            const cols = columns(spec)

            if (cols.length === 0)
                this.error("the column specification of a table needs at least one column")

            this.leaveVmode()

            const table: Table = { ...options, columns: cols, rows: [], rules: [] }
            const env = this._stack.top.kind === "env" ? this._stack.top.env : undefined
            const row: Row = { rules: [], cells: [] }

            this._tables.push({
                table, env, row, ...this._openCell(table, row, env),
                paragraph: this.paragraph,
                source: this._expansions.length,
                ended: false
            })
        }

        /**
         * End the innermost table, which has to be what is innermost at all.
         *
         * @returns the table (ready for output to be created from)
         */
        endTable(): Table
        {
            const table = this._tables.at(-1)

            if (!table)
                this.error("there is no table to end here")

            this._endCell(table.env ? `\\end{${table.env}}` : "the end of the table")

            // nothing follows the last \\: that is no row, but the rules there are those below the table
            const { row, cell } = table

            if (row.cells.length === 1 && cell.content.length === 0 && !cell.multicolumn)
                table.table.rules = row.rules
            else
                table.table.rows.push(row)

            table.ended = true
            this._tables.pop()

            // the lists and paragraphs in the cells are none of the paragraph that the table is in
            this.paragraph = table.paragraph

            return table.table
        }


        // \hline: a rule over all columns, above the row that begins here
        hline(): void
        {
            this.rulesHere("\\hline").push("hline")
        }

        // \cline{first-last}: a rule over these columns (counted from 1), above the row that begins here
        cline(columns: string): void
        {
            const rule = this.ruleColumns(columns, "\\cline")
            this.rulesHere("\\cline").push(rule)
        }

        /**
         * The horizontal rules above the row that begins here, for a macro to add rules to them.
         *
         * @param by the macro, for the error message
         */
        rulesHere(by: string): Rule[]
        {
            const table = this._tables.at(-1)

            if (!table || !this.atCellStart() || table.row.cells.length > 1 || table.cell.multicolumn)
                this.error(`misplaced ${by}: it has to follow \\\\, or be at the beginning of a table`)

            return table.row.rules
        }

        // the columns "i-j" (counted from 1) that a macro puts a rule under, as { first, last }, counted from 0
        ruleColumns(columns: string, by: string): { first: number, last: number }
        {
            const range = /^(\d+)\s*-\s*(\d+)$/.exec(columns.trim())
            if (!range)
                this.error(`${by}: columns expected, as i-j`)

            const [ first, last ] = [ Number(range[1]), Number(range[2]) ]
            const table = this._tables.at(-1)

            if (table && !(first >= 1 && first <= last && last <= table.table.columns.length))
                this.error(`${by}: there are no columns ${first}-${last}`)

            return { first: first - 1, last: last - 1 }
        }


        /**
         * \multicolumn{n}{spec}{content}: the current cell takes n columns, and it is typeset like spec tells,
         * with only the separators that are given there. This has to be the first thing in the cell.
         */
        multicolumn(n: number, spec: ColumnSpec[], content: unknown): void
        {
            const table = this._tables.at(-1)

            if (!table || !this.atCellStart() || table.cell.multicolumn)
                this.error("misplaced \\multicolumn: it has to be the first thing in a cell of a table")

            const cols = columns(spec)

            if (cols.length !== 1)
                this.error("\\multicolumn: the specification has to be the one of a single column")

            if (!(n >= 1 && this._column(table) + n <= table.table.columns.length))
                this.error(`\\multicolumn: the table has no ${n} columns left here`)

            table.cell.span = n
            table.cell.column = cols[0]
            table.cell.multicolumn = true

            // the content has its attributes already
            this.emit(content)
        }


        //////////////////////////////////////////////////////////////
        //// API: rows and cells - for the parser, and for macros ////
        //////////////////////////////////////////////////////////////


        // &: end the current cell of the innermost table, and begin the next one
        nextCell(): void
        {
            if (this._tables.length === 0)
                this.error("misplaced alignment tab character &: there is no table here")

            this._beginCell(this._tables.at(-1)!, this._endCell("&"))
        }

        /**
         * \\: end the current row of the innermost table, and begin the next one
         *
         * @param space additional space below the row
         */
        endRow(space?: Length): void
        {
            const table = this._tables.at(-1)

            if (!table)
                this.error("there is no table here to end the row of")

            const at = this._endCell("\\\\")

            table.row.space = space
            table.table.rows.push(table.row)

            this._beginRow(table, at)
        }


        _beginRow(table: OpenTable, at?: number): void
        {
            table.row = { rules: [], cells: [] }
            this._beginCell(table, at)
        }

        _beginCell(table: OpenTable, at?: number): void
        {
            Object.assign(table, this._openCell(table.table, table.row, table.env, at))
        }

        // the column that the current cell of the table is in, counted from 0
        _column(table: OpenTable): number
        {
            return table.row.cells.reduce((n, cell) => n + cell.span, 0) - table.cell.span
        }

        /**
         * Begin the next cell of a row of a table: a group, and a level of the output.
         *
         * @param env the environment of the table
         * @param at which level of the output the cell is (default: the innermost)
         */
        _openCell(table: Table, row: Row, env: string | undefined, at: number = this._levels.length): Pick<OpenTable, "cell" | "group" | "level">
        {
            const column = row.cells.reduce((n, cell) => n + cell.span, 0)

            if (column >= table.columns.length)
                this.error("extra alignment tab &: the row has more cells than the table has columns")

            // font declarations of the group the table is in stay active in its cells
            this.enterGroup(true, "cell")
            const group = this._stack.top
            group.env = env

            const level: Level = { kind: "cell", nodes: [] }
            this._levels.splice(at, 0, level)

            const cell: Cell = { column: table.columns[column], span: 1, multicolumn: false, content: level.nodes, align: null }
            row.cells.push(cell)

            return { cell, group, level }
        }

        /**
         * End the current cell of the innermost table, which has to be the innermost group.
         *
         * @param by what ends the cell, for the error message
         * @returns which level of the output the cell was
         */
        _endCell(by: string): number
        {
            const table = this._tables.at(-1)!

            const align = this.alignment()
            this.exitGroup("cell", by)                  // reports the group that is in the way
            table.cell.align = align

            // The levels above the cell are those of macros defined in the document that are being expanded
            // in the cell (see the fragment_h rule): their output so far is content of the cell.
            const at = this._levels.lastIndexOf(table.level)

            for (const capture of this._levels.slice(at + 1))
                table.level.nodes.push(...capture.nodes.splice(0))

            this._levels.splice(at, 1)
            return at
        }

        // A macro may begin a table without ending it: then the source around the macro is the one the table is in.
        override expand(name: string, source: string, mode: "H" | "V"): unknown
        {
            try {
                return super.expand(name, source, mode)
            } finally {
                for (const table of this._tables)
                    table.source = Math.min(table.source, this._expansions.length)
            }
        }

        // A macro may begin a table without ending it: then the cells that were begun since are levels above
        // the output of its expansion.
        override endCapture(): unknown[]
        {
            const at = this._levels.findLastIndex(level => level.kind !== "cell")

            if (at < this._levels.length - 1 && this._levels[at].kind === "capture")
                return this._levels.splice(at, 1)[0].nodes

            return super.endCapture()
        }


        ////////////////////////////
        //// API for the parser ////
        ////////////////////////////


        // is a cell of a table the innermost group?
        inCell(): boolean
        {
            return this._stack.top.kind === "cell"
        }

        // Is this the beginning of a cell, with nothing in the cell yet? TeX ignores spaces there.
        atCellStart(): boolean
        {
            const table = this._tables.at(-1)

            // the levels above the cell are those of macros that are being expanded in it, see _endCell()
            return !!table && this._stack.top === table.group
                && this._levels.slice(this._levels.lastIndexOf(table.level)).every(level => level.nodes.length === 0)
        }

        // is the current cell one of a column of paragraphs?
        inParagraphCell(): boolean
        {
            return this._tables.at(-1)?.cell.column.align === "p"
        }

        /**
         * Do the cells of a table follow here, for the parser to parse them (rule cells)?
         *
         * In a cell, text is not part of the paragraph the table is in, it has to be added to the cell. That is
         * the case where a table began, and from then on, up to its end:
         *  - in the same source, where the parser already does so if this is asked there again;
         *  - if the source ends before, in the source around it - a macro, or the code of an environment, that
         *    was defined in the document may begin a table without ending it.
         *
         * But not in a macro that is expanded in a cell: it is part of the cell like text is, and so is its
         * output. It may still contain & and \\, see _endCell().
         *
         * The expansions form a stack: one that is expanded in a cell is above the source that the table is in.
         */
        cellsFollow(): boolean
        {
            const table = this._tables.at(-1)
            const depth = this._expansions.length

            return !!table && this._stack.top === table.group && table.loop !== depth && table.source === depth
        }

        // the parser begins to parse the cells of the innermost table; returns the table
        beginCells(): OpenTable
        {
            const table = this._tables.at(-1)!
            table.loop = this._expansions.length
            return table
        }

        // the parser is done with the cells of the table in this source
        endCells(table: OpenTable): void
        {
            table.loop = undefined
        }
    }

    return TablesMixin
}

export type TablesAPI = InstanceType<ReturnType<typeof Tables>>
