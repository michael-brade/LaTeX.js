import { type Constructor } from "../util/mixin.ts"

import type { GroupsAPI } from "./groups.ts"
import type { MacroManagementAPI } from "./macro-management.ts"
import type { MacroDef } from "../macro-manager.ts"
import type { MacroArgs, MacroFn, MacroMeta } from "../macros.ts"


/** the start rules of the parser for the expansion of a macro: horizontal or vertical material */
export type FragmentRule = "fragment_h" | "fragment_v"

/** parses a piece of LaTeX source with the generator the function was created for; returns the output */
export type ParseFragmentFn = (source: string, startRule: FragmentRule) => unknown

/** which of \newcommand, \renewcommand, \providecommand */
export type DefinitionKind = "new" | "renew" | "provide"


/** an expansion that is currently being parsed */
export interface ActiveExpansion {
    /** source position of the macro that is expanded; the positions in the expansion follow it */
    base: number
    /** the positions in the expansion are in the interval (base, base + width) */
    width: number
    /** length of the expanded source */
    length: number
    /** the level of group balancing of the expansion itself, outside of all its groups */
    level: number
}


declare module "./groups.ts" {
    interface StackItem {
        // the definitions that were replaced in this group, to restore them when the group ends:
        // macro name -> its definition in the document before (undefined if there was none)
        macros?: Map<string, MacroDef | undefined>
    }
}


// TeX's limit is much higher, but each level of expansion is a nested parse, which needs stack
const MAX_EXPANSION_DEPTH = 100

// macros that are handled by the parser and are not in the macro table
const PARSER_MACROS = new Set([
    "begin", "end", "noindent", "newline", "vspace", "smallskip", "medskip", "bigskip", "the", "showthe", "message",
    "verb", "symbol", "char", "value", "real", "endinput"
])

// a control word (\name) at the end of a string; an even number of backslashes before it are line breaks (\\)
const ENDS_WITH_CONTROL_WORD = /(?:^|[^\\])(?:\\\\)*\\[a-zA-Z]+$/

// The source of a macro body and of the arguments is a raw argument, from the parser: it has no comments.

// a macro or an environment at the beginning of a macro body, after spaces
const BODY_HEAD = /^\s*\\(?:begin\s*\{([a-zA-Z]+)\*?\}|([a-zA-Z]+))/


// Split a macro body at its parameters: the result alternates between source text (string) and parameter
// numbers (number, starting at 1); ## is a single #. Returns the illegal parameter if there is one.
function splitBody(body: string, nargs: number): (string | number)[] | string
{
    const parts: (string | number)[] = []
    let text = ""

    for (let i = 0; i < body.length; ++i) {
        const c = body[i]

        if (c === "\\") {                               // an escaped character is never a parameter (\#)
            text += c + (body[++i] ?? "")
        } else if (c !== "#") {
            text += c
        } else if (body[i + 1] === "#") {
            text += "#"
            ++i
        } else {
            const n = Number(body[i + 1])
            if (!(n >= 1 && n <= nargs))
                return "#" + (body[i + 1] ?? "")

            parts.push(text, n)
            text = ""
            ++i
        }
    }

    parts.push(text)
    return parts
}


// Put the arguments in the place of the parameters. This is a substitution of source text, whereas TeX
// substitutes tokens: so if a control word and a letter meet where an argument was inserted, a space keeps
// them apart (TeX's tokenizer skips spaces after a control word).
function substitute(parts: (string | number)[], args: string[]): string
{
    let source = ""

    for (const part of parts) {
        const piece = typeof part === "number" ? args[part - 1] : part

        if (/^[a-zA-Z]/.test(piece) && ENDS_WITH_CONTROL_WORD.test(source))
            source += " "

        source += piece
    }

    return source
}


export function Expansion<TBase extends Constructor<GroupsAPI & MacroManagementAPI>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and handles the macros that are defined in the document
     * (\newcommand etc.): their body is LaTeX source, and they are expanded by parsing the body, with
     * the arguments in the place of the parameters, with a nested run of the parser that shares this
     * generator and all its state.
     *
     * Limits, compared to TeX: the expansion is parsed on its own, so
     *  - it has to be complete: groups and environments must be balanced, and a macro at its end cannot
     *    take its arguments from the text after the expansion;
     *  - a macro is either horizontal or vertical material, see _bodyMode().
     */
    abstract class ExpansionMixin extends Base
    {
        // set by the parser: parses a fragment with this generator
        _parseFragment: ParseFragmentFn | undefined

        // the expansions currently being parsed, innermost last
        _expansions: ActiveExpansion[] = []

        // the macros whose mode is currently being determined, to end the recursion of recursive macros
        _classifying = new Set<string>()


        override reset(): void
        {
            super.reset()
            this._expansions = []
            this._classifying.clear()
        }

        public setParseFn(fn: ParseFragmentFn): void
        {
            this._parseFragment = fn
        }


        // The parser's position in an expansion is a position in the expanded source. To keep positions
        // ordered like the output, they are mapped to the open interval between the position of the
        // expanded macro and the next position in the source around it.
        override offset(): number
        {
            const inner = super.offset()
            const x = this._expansions.at(-1)

            return x ? x.base + x.width * (inner + 1) / (x.length + 2) : inner
        }


        // Is a right bracket just text here? Not where groups have to be balanced, in an argument: there
        // it may end an optional argument. But an expansion is no argument, even though its groups have to
        // be balanced.
        allowsRightBracket(): boolean
        {
            return !this.isBalanced() || this._groups.size === this._expansions.at(-1)?.level
        }


        //// definitions

        // definitions are local to the current group, like in TeX: remember what is replaced
        override newcommand(name: string, fn: MacroFn, meta?: MacroMeta): void
        {
            const replaced = (this._stack.top.macros ??= new Map())
            if (!replaced.has(name))
                replaced.set(name, this._manager.documentDefinition(name))

            super.newcommand(name, fn, meta)
        }

        override exitGroup(): void
        {
            const replaced = this._stack.top.macros

            super.exitGroup()

            if (replaced)
                for (const [name, def] of replaced)
                    this._manager.restore(name, def)
        }


        /**
         * \newcommand, \renewcommand, \providecommand: define the macro `name` with LaTeX source as its body.
         *
         * @param kind which of the three commands
         * @param name the name of the macro, without the backslash
         * @param nargs the number of arguments
         * @param optional the default of the first argument, which makes it an optional argument
         * @param body the source of the body, with the parameters #1 to #9
         * @param mode "V" if the body contains a paragraph break outside of groups, "H" otherwise: the parser
         *             determines it with the body (argument type "rb")
         */
        defineCommand(kind: DefinitionKind, name: string, nargs: number = 0, optional: string | undefined, body: string,
                      mode: "H" | "V"): void
        {
            if (PARSER_MACROS.has(name))
                this.error(`\\${name} cannot be redefined`)

            const defined = this.hasMacro(name)

            if (kind === "new" && (defined || name.startsWith("end")))
                this.error(`command \\${name} already defined, or its name starts with \\end`)

            if (kind === "renew" && !defined)
                this.error(`command \\${name} undefined`)

            if (kind === "provide" && defined)
                return

            if (!Number.isInteger(nargs) || nargs < 0 || nargs > 9)
                this.error(`\\${name}: the number of arguments has to be between 0 and 9`)

            const parts = splitBody(body, nargs)
            if (typeof parts === "string")
                this.error(`illegal parameter ${parts} in the definition of \\${name}`)

            // the arguments are not parsed, they are the source text to put in the place of the parameters
            const args: MacroArgs = []
            for (let i = 0; i < nargs; ++i)
                args.push(i === 0 && optional !== undefined ? "r?" : "r")

            const bodyMode = () => this._bodyMode(name, body, mode)

            const fn = (...given: (string | undefined)[]) => {
                const values = Array.from({ length: nargs }, (_, i) => given[i] ?? (i === 0 ? optional : undefined) ?? "")
                const result = this.expand(name, substitute(parts, values), bodyMode())

                return result == undefined ? [] : [ result ]
            }

            // the mode depends on the macros used in the body, which may be (re)defined later
            this.newcommand(name, fn as MacroFn, { get mode() { return bodyMode() }, args, expansion: true })
        }


        /**
         * The mode of a macro with the given body. TeX changes modes while it executes a macro; here, the
         * body is either
         *  - vertical material ("V"), a sequence of paragraphs: if it contains a paragraph break outside of
         *    groups (then `mode`, from the parser, is "V"), or if it begins with a vertical mode macro or
         *    environment;
         *  - or horizontal material ("H"), part of the paragraph it is used in, otherwise.
         */
        _bodyMode(name: string, body: string, mode: "H" | "V"): "H" | "V"
        {
            if (mode === "V")
                return "V"

            // a macro that begins with itself
            if (this._classifying.has(name))
                return "H"

            this._classifying.add(name)
            try {
                const [, env, macro] = BODY_HEAD.exec(body) ?? []

                return this._manager.isVmode(env ?? macro ?? "") ? "V" : "H"
            } finally {
                this._classifying.delete(name)
            }
        }


        //// expansion

        /**
         * Expand a macro: parse the source of its expansion, which changes the state of this generator like
         * the same source in the place of the macro would.
         *
         * @param name the name of the macro, for error messages
         * @param source the source to parse
         * @param mode parse horizontal ("H") or vertical ("V") material
         * @returns the output: a node, or undefined if there is none
         */
        expand(name: string, source: string, mode: "H" | "V"): unknown
        {
            if (!this._parseFragment)
                this.error(`\\${name} cannot be expanded: the parser is not set`)

            if (this._expansions.length >= MAX_EXPANSION_DEPTH)
                this.error(`\\${name}: too many nested expansions (recursive macro?)`)

            // An end of line at the end of the source is just a space, like the one that follows it in a file - at the
            // end of the input, the parser would take it for a paragraph break; a single blank stays a space there (see
            // trailing_space in the grammar).
            if (mode === "H")
                source = source.replace(/[ \t\r\n]+$/, " ")

            // the nested parse sets its own error and range functions
            const errorFn = this._errorFn
            const rangeFn = this._rangeFn

            const outer = this._expansions.at(-1)
            this._expansions.push({
                base: this.offset(),
                width: outer ? outer.width / (outer.length + 2) : 1,
                length: source.length,
                level: this._groups.size + 1        // the fragment rules start a new level of balancing
            })

            let failed: string | undefined
            try {
                return this._parseFragment(source, mode === "V" ? "fragment_v" : "fragment_h")
            } catch (e) {
                // a syntax error of the nested parse: its location is a location in the expansion
                if (!(e instanceof Error && e.name === "SyntaxError" && "location" in e))
                    throw e

                // (said only once for a macro that expands to itself)
                const where = ` (in the expansion of \\${name})`
                failed = e.message.endsWith(where) ? e.message : e.message + where
            } finally {
                this._expansions.pop()
                this._errorFn = errorFn
                this._rangeFn = rangeFn
            }

            // report it as an error of the macro in the source
            this.error(failed)
        }
    }

    return ExpansionMixin
}

export type ExpansionAPI = InstanceType<ReturnType<typeof Expansion>>
