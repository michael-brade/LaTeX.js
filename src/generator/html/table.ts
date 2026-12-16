import type { Cell, Column, ColumnSkip, Row, Rule, Separator, Table } from '../tables.ts';
import { createTag, appendChildren } from './elements.ts';


/**
 * The HTML of a table (tabular): an inline <table>.
 *
 * A column of the HTML table is a col (like in colspan), a column of the LaTeX table a column. There is a col for
 *  - each column of the LaTeX table, for its cells,
 *  - each @-expression with text, which is repeated in every row,
 *  - each \extracolsep between two columns, which is empty space,
 *  - each vertical rule that follows another one: its col is the space between them (\doublerulesep),
 *  - and, in a table of a given width without \fill, the space left at the end of the rows.
 *
 * The other vertical rules are borders of the cells next to them, so they have the height of the row. A rule belongs
 * to the cell left of it, the rules at the beginning of a row to the first cell, like in LaTeX: see columns() in
 * tables.ts. A \multicolumn cell spans the cols of its columns, and its own rules are its borders.
 *
 * A \multirow cell has a rowspan, and the cells it takes are left out, as are the parts of the rules that would cross
 * it. Only empty cells can be taken: LaTeX puts the text over whatever there is, a browser cannot.
 *
 * The horizontal rules (\hline, \cline) are rows of their own, hidden from assistive technology.
 *
 * Every row has the cells of the HTML table up to its last cell: a row that has fewer cells than the table has
 * columns has no cells, and so no vertical rules, after it, like in LaTeX.
 */


/** a col, and the vertical rules at its sides */
type Col =
    ( { kind: "cell" }                          // the cells of the column
    | { kind: "text", text: Node }              // the text of an @-expression
    | { kind: "rulesep" }                       // the space between two vertical rules
    ) & { ruleLeft?: boolean, ruleRight?: boolean };


// the cols of a column, in their order: its separators before it (only the first column has those), its cells,
// and its separators after it
function colsOf(column: Column<Node>): Col[]
{
    const result: Col[] = [];
    let leading = 0;                // rules before the first col

    const add = (col: Col) => {
        // the rules before the first col: the last one is its left border, the others each have a col, the space
        // after them
        if (leading) {
            for (let i = 1; i < leading; i++)
                result.push({ kind: "rulesep", ruleLeft: true });

            col.ruleLeft = true;
            leading = 0;
        }

        result.push(col);
    };

    const separators = (separators: Separator<Node>[]) => {
        for (const sep of separators) {
            if ("text" in sep) {
                add({ kind: "text", text: sep.text });
                continue;
            }

            const last = result.at(-1);

            if (!last)
                leading++;
            else if (!last.ruleRight)
                last.ruleRight = true;
            else
                result.push({ kind: "rulesep", ruleRight: true });
        }
    };

    separators(column.before);
    add({ kind: "cell" });
    separators(column.after);

    return result;
}


function td(classes?: string, style?: string, colspan: number = 1): HTMLElement
{
    const el = createTag("td", classes, style);

    if (colspan > 1)
        el.setAttribute("colspan", String(colspan));

    return el;
}

// the classes of the vertical rules of a col
function rules(col: Pick<Col, "ruleLeft" | "ruleRight">): string[]
{
    return [ col.ruleLeft ? "rule-l" : "", col.ruleRight ? "rule-r" : "" ];
}

function classes(...names: (string | false | null | undefined)[]): string
{
    return names.filter(Boolean).join(" ");
}


/**
 * Create the HTML of a table.
 *
 * @param table the table, see Tables
 * @param lengths the CSS custom properties of the lengths of the table that differ from those in base.css,
 *        like "--tabcolsep:12pt"
 */
export function createTable(table: Table<Node>, lengths: string[]): HTMLElement
{
    const cols = table.columns.map(colsOf);

    // the cols of each column: the first one, and the one after its last one (its \extracolsep is not part of it)
    const start: number[] = [];
    const end: number[] = [];
    // the \extracolsep after a column, except after the last one; \fill only takes the space left in a table of a
    // given width (tabular*), so a table of its natural width has no \fill spaces
    const skip: (ColumnSkip | undefined)[] = table.columns.map((column, i) =>
        i < table.columns.length - 1 && (column.skip !== "fill" || table.width) ? column.skip : undefined);

    // The \fill spaces share the space left equally: a percentage of the width of the table makes the browser give
    // them all of it, and the same amount each. If there are none, the space is left empty at the end of the rows,
    // in a col of its own.
    const fills = skip.filter(s => s === "fill").length;
    const fill = `width:${+(100 / fills).toFixed(3)}%`;
    const filler = !!table.width && !fills;

    let n = 0;                      // the number of cols

    cols.forEach((own, i) => {
        start.push(n);
        n += own.length;
        end.push(n);

        if (skip[i] !== undefined)
            n++;
    });

    if (filler)
        n++;


    const style = [ ...lengths ];

    if (table.stretch !== undefined && table.stretch !== 1)
        style.push(`--arraystretch:${table.stretch}`);

    if (table.width)
        style.push(`width:${table.width.value}`);

    const el = createTag("table", classes("tabular", table.pos === "t" && "top", table.pos === "b" && "bottom"),
                         style.join(";"));

    const tbody = createTag("tbody");
    el.append(tbody);

    const spans = rowSpans(table.rows);

    // the \multirow cells that take cols of the current row: each gets higher with every row of the HTML table, also
    // with those of the rules
    let open: { el: HTMLElement, from: number, to: number, rows: number }[] = [];

    const addRow = (tr: HTMLElement) => {
        tbody.append(tr);

        for (const { el } of open)
            el.setAttribute("rowspan", String(Number(el.getAttribute("rowspan") ?? 1) + 1));

        return tr;
    };

    // add a cell to a row that spans the cols from...to, without those that a \multirow cell takes
    const addCell = (tr: HTMLElement, from: number, to: number, create: (span: number) => HTMLElement) => {
        for (const taken of open.filter(o => o.to > from && o.from < to).sort((a, b) => a.from - b.from)) {
            if (taken.from > from)
                tr.append(create(taken.from - from));

            from = taken.to;
        }

        if (to > from)
            tr.append(create(to - from));
    };


    // a row of horizontal rules: \hline, or consecutive \clines in the order of their columns
    const ruleRow = (kind: "hline" | "cline") => {
        const tr = createTag("tr", kind);
        tr.setAttribute("aria-hidden", "true");
        return addRow(tr);
    };

    const horizontalRules = (rules: Rule[]) => {
        let clines: HTMLElement | undefined;
        let clineEnd = 0;           // the col after the last \cline in it

        for (const rule of rules) {
            if (rule === "hline") {
                addCell(ruleRow("hline"), 0, n, span => td("", "", span));
                clines = undefined;
                continue;
            }

            const from = start[rule.first];
            const to = end[rule.last];

            if (!clines || from < clineEnd) {
                clines = ruleRow("cline");
                clineEnd = 0;
            }

            addCell(clines, clineEnd, from, span => td("", "", span));
            addCell(clines, from, to, span => td("rule", "", span));
            clineEnd = to;
        }
    };


    for (const row of table.rows) {
        horizontalRules(row.rules);

        const tr = addRow(createTag("tr", "", row.space ? `--rowsep:${row.space.value}` : ""));
        const begun: typeof open = [];
        let i = 0;                  // the column
        let filled = 0;             // the col after the last cell

        for (const own of row.cells) {
            const last = i + own.span - 1;

            // a \multirow whose rows are above its own is in the first of them
            const span = spans.begin.get(own);
            const cell = span?.cell ?? own;
            const begin = (el: HTMLElement, from: number, to: number) => {
                if (span)
                    begun.push({ el, from, to, rows: span.rows });

                return el;
            };

            if (cell.multicolumn) {
                if (!spans.taken.has(own))
                    tr.append(begin(multicolumn(cell, end[last] - start[i]), start[i], end[last]));
            } else {
                cols[i].forEach((col, c) => {
                    if (col.kind !== "cell")
                        tr.append(colCell(col, cell));
                    else if (!spans.taken.has(own))
                        tr.append(begin(colCell(col, cell), start[i] + c, start[i] + c + 1));
                });
            }

            filled = end[last];

            const space = skip[last];
            if (space !== undefined) {
                tr.append(space === "fill" ? td("skip", fill) : td("skip", `min-width:${space.value}`));
                filled++;
            }

            i = last + 1;
        }

        if (filler)
            addCell(tr, filled, n, span => td("skip", "width:100%", span));

        // if all cells take several rows, an empty one at the end still gives this row the height of a line
        if (tr.childNodes.length === begun.length)
            tr.append(td("l nolsep norsep"));

        open = [ ...open, ...begun ].filter(o => --o.rows > 0);
    }

    horizontalRules(table.rules);

    return el;
}


/**
 * Which cells take several rows (\multirow): as many of the rows it asks for as have an empty cell in its columns, or
 * none, if the row is shorter.
 *
 * @returns begin: the first cell of each span, with the \multirow cell that is there instead, and the number of rows;
 *          taken: the cells in the other rows of a span
 */
function rowSpans(rows: Row<Node>[]): { begin: Map<Cell<Node>, { cell: Cell<Node>, rows: number }>, taken: Set<Cell<Node>> }
{
    const begin = new Map<Cell<Node>, { cell: Cell<Node>, rows: number }>();
    const taken = new Set<Cell<Node>>();

    // the cells of each row by the column they begin in
    const cells = rows.map(row => {
        let column = 0;
        return new Map(row.cells.map(cell => {
            const at = column;
            column += cell.span;
            return [ at, cell ];
        }));
    });

    const empty = (cell: Cell<Node>) => !cell.multirow && !taken.has(cell) && !begin.has(cell) && cell.content.every(isEmpty);

    cells.forEach((row, r) => row.forEach((cell, column) => {
        if (!cell.multirow)
            return;

        const step = cell.multirow.rows < 0 ? -1 : 1;
        const span = [ cell ];
        let count = 1;

        for (let at = r + step; count < Math.abs(cell.multirow.rows) && at in cells; at += step, count++) {
            const other = cells[at].get(column);

            if (other ? other.span !== cell.span || !empty(other) : step < 0 || overlaps(cells[at], column, cell.span))
                break;

            if (other)
                span.push(other);
        }

        if (count === 1)
            return;

        const first = step < 0 ? span.at(-1)! : cell;
        begin.set(first, { cell, rows: count });

        for (const other of span)
            if (other !== first)
                taken.add(other);
    }));

    return { begin, taken };
}

// does a cell of the row take any of the span columns that begin with the given one?
function overlaps(row: Map<number, Cell<Node>>, column: number, span: number): boolean
{
    return [ ...row ].some(([at, cell]) => at < column + span && at + cell.span > column);
}

function isEmpty(node: Node): boolean
{
    return node.nodeType === 11 && [ ...node.childNodes ].every(isEmpty);
}


// the cell of a col in a row: the cell of the column, the text of an @-expression, or the space between two rules
function colCell(col: Col, cell: Cell<Node>): HTMLElement
{
    switch (col.kind) {
        case "cell":
            return appendChildren(td(cellClasses(cell, ...rules(col)), width(cell, "min-width")), multirowContent(cell));
        case "text":
            return appendChildren(td(classes("colsep", ...rules(col))), col.text.cloneNode(true));
        case "rulesep":
            return td(classes("rulesep", ...rules(col)));
    }
}

// a \multicolumn cell that spans the given number of cols
function multicolumn(cell: Cell<Node>, span: number): HTMLElement
{
    const own = colsOf(cell.column);

    // usually, a \multicolumn has at most a rule at each side: those are its borders
    if (own.length === 1)
        return multicolumnContent(td(cellClasses(cell, ...rules(own[0])), "", span), cell);

    // otherwise, the cell contains its separators in a line, so its rules are only as high as its content, not as
    // the row
    const { before, after } = cell.column;
    const separator = (sep: Separator<Node>) =>
        "rule" in sep ? createTag("span", "vline")
                      : appendChildren(createTag("span", "colsep"), sep.text.cloneNode(true));

    const line = createTag("div");
    line.append(...before.map(separator), multicolumnContent(createTag("div", cellClasses(cell)), cell),
                ...after.map(separator));

    return appendChildren(td("multicolumn", "", span), line);
}

// the content of a \multicolumn cell: the cell is as wide as the cols it spans, so the text of a paragraph column
// is in a box of the width of the column, which, like the \vtop of LaTeX, has the baseline of its first line
function multicolumnContent(el: HTMLElement, cell: Cell<Node>): HTMLElement
{
    if (!cell.column.width)
        return appendChildren(el, multirowContent(cell));

    return appendChildren(el, appendChildren(createTag("div", "pbox", width(cell, "width")), multirowContent(cell)));
}

// the content of a cell; the one of a \multirow of a given width is in a box
function multirowContent({ content, multirow }: Cell<Node>): Node[]
{
    return multirow?.width ? [ appendChildren(createTag("div", "pbox", `width:${multirow.width.value}`), content) ] : content;
}

// a cell is typeset like its column tells, or like the declaration in it that changes how its text is aligned
function cellClasses(cell: Cell<Node>, ...extra: string[]): string
{
    const { align, sepBefore, sepAfter } = cell.column;
    const multirow = cell.multirow && { t: "multirow top", c: "multirow", b: "multirow bottom" }[cell.multirow.pos];
    return classes(align, !sepBefore && "nolsep", !sepAfter && "norsep", cell.align, multirow, ...extra);
}

// the width of a paragraph column: a cell gets a minimum width, which, since a cell is as narrow as possible (see
// base.css), is its width, also if the table is in a narrower container or has to make room for \fill spaces
function width(cell: Cell<Node>, property: "width" | "min-width"): string
{
    return cell.column.width ? `${property}:${cell.column.width.value}` : "";
}
