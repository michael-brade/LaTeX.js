import type { MacroManager } from "../macro-manager.ts"
import { ENDS_WITH_CONTROL_WORD } from "../generator/expansion.ts"


/**
 * A state of TeX's input processor (TeXbook, chapter 8):
 *  - N at the beginning of a line; here an end of line is a paragraph break, and blanks are skipped; every line starts
 *    in state N
 *  - M in the middle of a line; here a blank or an end of line is a space token, and the state becomes S
 *  - S while it skips blanks; here blanks and ends of line are skipped
 * In any state, a control word or a control space leads to state S, any other character or control symbol to state M.
 */
export type TexState = "N" | "M" | "S"

/** an error with a location like the ones of peggy, see Input.inSource() */
export interface LocatedError
{
    message: string
    location: { start: Position, end: Position }
}

/** a position in a text, the way peggy gives it */
export interface Position
{
    offset: number
    line: number
    column: number
}

// an expansion: the part [start, end) of the input was replaced by `length` characters, the expansion of the macro
// `name` (e.g. "\\foo"); an error in it is reported at the position `at` of the input before, as one in the expansion
// of `name` if there is one (see Input.sourcePosition())
interface Expansion
{
    start: number
    end: number
    length: number
    at: number
    name: string | undefined
}

// a recursive macro: this many expansions in a row without the input after them getting shorter are an error
const MAX_NESTED = 100

const isLetter = (c: number) => c >= 65 && c <= 90 || c >= 97 && c <= 122       // a-z, A-Z
const isBlank = (c: number) => c === 32 || c === 9                                // space, tab



/**
 * A string that can be changed: splice() replaces a part of it. It has the methods of a string that the parser that
 * peggy generates uses (length, charCodeAt(), charAt(), codePointAt(), substr(), substring()), and slice(), so the
 * parser takes it for its input string.
 *
 * It is a list of pieces, so that a change doesn't copy the text after it: in a long document that uses a macro
 * thousands of times, that would take most of the time. The parser reads the input from the beginning to the end,
 * mostly, and changes it where it is, so it mostly reads in the piece it read last, or in the next one.
 */
export class EditableString
{
    length: number

    // the text: its pieces, none of them empty, and the position where each one starts
    readonly #pieces: string[]
    readonly #starts: number[]

    // the piece read last: its index, its text and its range [start, end); none: -1 and an empty range
    #i = -1
    #piece = ""
    #start = 0
    #end = 0

    constructor(s: string)
    {
        this.length = s.length
        this.#pieces = s.length > 0 ? [s] : []
        this.#starts = s.length > 0 ? [0] : []
    }

    // The parser calls these at almost every position, and often (it matches each literal with substr()), so they
    // look in the piece read last first.

    charCodeAt(pos: number): number
    {
        const start = this.#start
        if (pos >= start && pos < this.#end)
            return this.#piece.charCodeAt(pos - start)

        return this.#seek(pos) ? this.#piece.charCodeAt(pos - this.#start) : NaN
    }

    charAt(pos: number): string
    {
        const start = this.#start
        if (pos >= start && pos < this.#end)
            return this.#piece.charAt(pos - start)

        return this.#seek(pos) ? this.#piece.charAt(pos - this.#start) : ""
    }

    codePointAt(pos: number): number | undefined
    {
        const c = this.charCodeAt(pos)

        if (Number.isNaN(c))
            return undefined

        // a high surrogate: with a low one after it, the two are one code point
        if (c >= 0xD800 && c <= 0xDBFF) {
            const d = this.charCodeAt(pos + 1)
            if (d >= 0xDC00 && d <= 0xDFFF)
                return (c - 0xD800) * 0x400 + (d - 0xDC00) + 0x10000
        }

        return c
    }

    substr(from: number, length?: number): string
    {
        const start = this.#start
        if (from >= start && from + length! <= this.#end)          // (without length, NaN: not here)
            return this.#piece.substr(from - start, length)

        if (from < 0)
            from = Math.max(this.length + from, 0)

        return this.#substring(from, length === undefined ? this.length : from + Math.max(length, 0))
    }

    substring(from: number, to?: number): string
    {
        const start = this.#start
        if (from >= start && to! <= this.#end && from <= to!)       // (without to, NaN: not here)
            return this.#piece.substring(from - start, to! - start)

        return this.#substring(from, to ?? this.length)
    }

    slice(from: number, to?: number): string
    {
        if (from < 0)
            from = Math.max(this.length + from, 0)

        to ??= this.length
        if (to < 0)
            to = Math.max(this.length + to, 0)

        return from < to ? this.substring(from, to) : ""
    }

    toString(): string
    {
        return this.#pieces.join("")
    }

    /** replaces the part [start, end) by `text` */
    splice(start: number, end: number, text: string): void
    {
        const pieces = this.#pieces
        const starts = this.#starts
        const n = pieces.length

        // the pieces a to b contain start and end (n: none, at the end of the text); they are replaced by the part of
        // a before start, the text, and the part of b after end, unless these are empty
        const a = start < this.length ? this.#index(start) : n
        const b = end < this.length ? this.#index(end) : n

        const parts: string[] = []
        const partStarts: number[] = []

        if (a < n && start > starts[a]) {
            parts.push(pieces[a].substring(0, start - starts[a]))
            partStarts.push(starts[a])
        }
        if (text.length > 0) {
            parts.push(text)
            partStarts.push(start)
        }
        if (b < n) {
            parts.push(pieces[b].substring(end - starts[b]))
            partStarts.push(start + text.length)
        }

        const count = Math.min(b, n - 1) - a + 1
        pieces.splice(a, count, ...parts)
        starts.splice(a, count, ...partStarts)

        // the pieces after them move
        const delta = text.length - (end - start)
        for (let i = a + parts.length; i < starts.length; ++i)
            starts[i] += delta

        this.length += delta

        this.#i = -1
        this.#piece = ""
        this.#start = this.#end = 0
    }

    // like String.prototype.substring()
    #substring(from: number, to: number): string
    {
        from = from > 0 ? Math.min(from, this.length) : 0
        to = to > 0 ? Math.min(to, this.length) : 0

        return from <= to ? this.#text(from, to) : this.#text(to, from)
    }

    // the text [from, to), 0 <= from <= to <= length
    #text(from: number, to: number): string
    {
        if (from === to)
            return ""

        this.#seek(from)
        let s = this.#piece.substring(from - this.#start, Math.min(to, this.#end) - this.#start)

        while (to > this.#end) {
            this.#use(this.#i + 1)
            s += this.#piece.substring(0, Math.min(to, this.#end) - this.#start)
        }

        return s
    }

    // make the piece that contains pos the one read last; false if there is none
    #seek(pos: number): boolean
    {
        if (!(pos >= 0 && pos < this.length))
            return false

        this.#use(this.#index(pos))
        return true
    }

    #use(i: number): void
    {
        this.#i = i
        this.#piece = this.#pieces[i]
        this.#start = this.#starts[i]
        this.#end = this.#start + this.#piece.length
    }

    // the index of the piece that contains pos, 0 <= pos < length
    #index(pos: number): number
    {
        const starts = this.#starts
        const i = this.#i

        // the parser reads on in the next piece, or backtracks into the one before
        if (i >= 0) {
            if (pos >= this.#end && i + 1 < starts.length && (i + 2 === starts.length || pos < starts[i + 2]))
                return i + 1
            if (pos < this.#start && i > 0 && pos >= starts[i - 1])
                return i - 1
        }

        // the last piece that starts at pos or before it
        let lo = 0
        let hi = starts.length - 1

        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1
            if (starts[mid] <= pos)
                lo = mid
            else
                hi = mid - 1
        }

        return lo
    }
}



/**
 * The input of the parser: the source, in which the macros that are defined in the document are replaced by their
 * expansions where the parser comes to them, like in TeX (see the rule expand of the grammar). Besides that, it knows
 * the state of TeX's input processor at each position, and where in the source an error in the input is.
 */
export class Input extends EditableString
{
    /** the source as it was given: errors are reported at their position in it, see inSource() */
    readonly source: string

    readonly #macros: MacroManager

    // the expansions so far, in order
    readonly #expansions: Expansion[] = []

    // a recursive macro: the number of expansions in a row since the input after an expansion last got shorter, and
    // its length after the last one
    #nested = 0
    #restLength = Infinity

    // the position where expandable() found nothing to expand, while the input and the definitions are the same: it
    // is asked there again and again (e.g. every escape expands first)
    #nothingAt = -1
    #nothingExpansions = 0
    #nothingVersion = 0

    // the state at the beginning of the input
    readonly #startState: TexState

    // Expansions are in the input, but TeX did not read them as characters: it read them, in state M, when the macro
    // was defined, and after an expansion goes on reading the input in the state it was in after the macro. So the
    // state at these positions is not the one the characters before give: [position, state], sorted.
    readonly #marks: [number, TexState][] = []

    // the same position is asked for repeatedly by the alternatives of the rules, so remember the last answer
    #statePos = -1
    #stateAt: TexState = "N"


    /**
     * @param source the source
     * @param macros the macros, to know which ones are defined in the document
     * @param startState the state of TeX's input processor at the beginning: N, except in the expansion of a macro
     *      for a macro written in JavaScript (the start rule fragment), which continues a line: M
     */
    constructor(source: string, macros: MacroManager, startState: TexState)
    {
        super(source)
        this.source = source
        this.#macros = macros
        this.#startState = startState
    }


    //// expansion

    /**
     * Is there anything to expand at the position? This is only a quick check for a macro that is defined in the
     * document, \begin or \end of an environment that is, and \end{document}.
     */
    expandable(pos: number): boolean
    {
        if (this.charCodeAt(pos) !== 92)                                    // "\\"
            return false

        const macros = this.#macros

        if (pos === this.#nothingAt && this.#nothingExpansions === this.#expansions.length
                && this.#nothingVersion === macros.version)
            return false

        const name = this.#letters(pos + 1)
        let found: boolean

        if (name === "begin" || name === "end") {
            // \begin{env}, maybe with blanks before the brace; without {env}, the parser looks closer
            let i = pos + 1 + name.length
            while (isBlank(this.charCodeAt(i)))
                ++i

            const env = this.charCodeAt(i) === 123 ? this.#letters(i + 1) : ""         // "{"
            found = env === "" || this.charCodeAt(i + 1 + env.length) !== 125          // "}"
                || env === "document" || macros.isExpansion(env)
        } else
            found = name !== "" && macros.isExpansion(name)

        if (!found) {
            this.#nothingAt = pos
            this.#nothingExpansions = this.#expansions.length
            this.#nothingVersion = macros.version
        }

        return found
    }

    // the letters from position i on
    #letters(i: number): string
    {
        let j = i
        while (isLetter(this.charCodeAt(j)))
            ++j

        return this.substring(i, j)
    }

    /**
     * Replace the part [start, end) of the input, which is at the position of the parser or after it, by the
     * expansion `text` of the macro `name`. Errors in the expansion are reported at the position `at`, as errors in
     * the expansion of `name` if `named` (the \begin and \end of an environment are not: only what their code expands
     * to).
     *
     * @returns false, and changes nothing, if this is the 100th expansion in a row: a recursive macro
     */
    replace(start: number, end: number, text: string, name: string, at: number, named = true): boolean
    {
        const rest = this.length - end

        this.#nested = rest < this.#restLength ? 0 : this.#nested + 1
        this.#restLength = rest

        if (this.#nested >= MAX_NESTED)
            return false

        // a control word at the end of the expansion must not take the letters after it into its name
        if (isLetter(this.charCodeAt(end)) && ENDS_WITH_CONTROL_WORD.test(text))
            text += " "

        // the start of the expansion is in state M, the input after it goes on in the state it was in after the macro
        const state = this.texState(end)
        const delta = text.length - (end - start)
        const marks = this.#marks

        let i = marks.length
        while (i > 0 && marks[i - 1][0] >= start)
            --i

        const after = marks.splice(i)
            .filter(([pos]) => pos >= end)
            .map(([pos, s]): [number, TexState] => [pos + delta, s])
            .filter(([pos]) => pos !== start + text.length)

        if (text.length > 0)
            marks.push([start, "M"])
        marks.push([start + text.length, state], ...after)

        this.#expansions.push({ start, end, length: text.length, at, name: named ? name : undefined })
        this.splice(start, end, text)
        this.#statePos = -1

        return true
    }


    //// TeX's input states

    /**
     * The state of TeX's input processor at a position. It only depends on the line up to the position, so it is
     * computed from the input when needed, rather than kept along: that way, it is right no matter how often the parser
     * backtracks.
     */
    texState(pos: number): TexState
    {
        if (pos === this.#statePos)
            return this.#stateAt

        let mark = this.#markAt(pos)

        // the next position in a run of blanks, which are asked for one after the other: a blank leaves state N as it
        // is, and leads to state S otherwise (this keeps a long run of blanks from taking quadratic time)
        if (pos === this.#statePos + 1 && mark === undefined && isBlank(this.charCodeAt(this.#statePos))) {
            this.#statePos = pos
            this.#stateAt = this.#stateAt === "N" ? "N" : "S"
            return this.#stateAt
        }

        let i = pos
        while (mark === undefined && i > 0 && isBlank(this.charCodeAt(i - 1)))
            mark = this.#markAt(--i)

        const blanks = i < pos
        const c = this.charCodeAt(i - 1)                // \n, \r, and the unicode line and paragraph separators

        this.#statePos = pos
        this.#stateAt = mark !== undefined                  ? (blanks && mark !== "N" ? "S" : mark)
                      : i === 0                             ? (blanks && this.#startState === "M" ? "S" : this.#startState)
                      : c === 10 || c === 13 ||
                        c === 0x2028 || c === 0x2029        ? "N"
                      : blanks || this.#endsWithControlWord(i) ? "S"     // after a space, a control space, a control word
                      :                                       "M"
        return this.#stateAt
    }

    // the state at the position if there is a mark there
    #markAt(pos: number): TexState | undefined
    {
        const marks = this.#marks
        let lo = 0, hi = marks.length

        while (lo < hi) {
            const mid = (lo + hi) >> 1
            if (marks[mid][0] < pos)
                lo = mid + 1
            else
                hi = mid
        }

        return lo < marks.length && marks[lo][0] === pos ? marks[lo][1] : undefined
    }

    // Does a control word (\name) end at position i? With an even number of backslashes before the letters, these
    // are linebreaks (\\) and the letters are text. Letters right after a mark are no name: the backslash would be
    // before it, in another piece of input.
    #endsWithControlWord(i: number): boolean
    {
        let j = i
        while (j > 0 && isLetter(this.charCodeAt(j - 1)) && this.#markAt(j) === undefined)
            --j

        if (j === i || this.#markAt(j) !== undefined)
            return false

        let k = j
        while (k > 0 && this.charCodeAt(k - 1) === 92 && this.#markAt(k) === undefined)
            --k

        return (j - k) % 2 === 1
    }


    //// errors

    /** an error at a position in the input is one at the position in the source that it comes from */
    inSource<E extends LocatedError>(e: E): E
    {
        if (this.#expansions.length === 0)
            return e

        const [start, names] = this.#sourcePosition(e.location.start.offset)
        const [end] = this.#sourcePosition(e.location.end.offset)

        e.location = { ...e.location, start: this.#sourceLocation(start), end: this.#sourceLocation(Math.max(start, end)) }

        for (const name of names)
            e.message += ` (in the expansion of ${name})`

        return e
    }

    // The position in the source of a position in the input, and the macros whose expansions it is in, innermost
    // first.
    //
    // A position in an expansion is one at the macro: at the position `at` (after its name), but the macro itself may
    // be in an expansion before, from its beginning (the end of its name may be the end of that expansion).
    #sourcePosition(pos: number): [number, string[]]
    {
        const names: string[] = []
        let after = 0               // the position is this far after pos: the one of the macro is after its beginning

        for (let i = this.#expansions.length - 1; i >= 0; --i) {
            const { start, end, length, at, name } = this.#expansions[i]

            if (pos >= start + length) {
                pos += end - start - length
            } else if (pos >= start) {
                after = at - start
                pos = start
                if (name !== undefined && !names.includes(name))
                    names.push(name)
            }
        }

        return [pos + after, names]
    }

    // line and column of a position in the source, counted like peggy does
    #sourceLocation(pos: number): Position
    {
        let line = 1, column = 1

        for (let i = 0; i < pos; ++i) {
            if (this.source.charCodeAt(i) === 10) {
                ++line
                column = 1
            } else {
                ++column
            }
        }

        return { offset: pos, line, column }
    }
}
