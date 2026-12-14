import { type Constructor } from "../util/mixin.ts"

import type { GroupKind, GroupsAPI } from "./groups.ts"
import type { MacroManagementAPI } from "./macro-management.ts"
import type { MacroDef } from "../macro-manager.ts"
import type { ExpansionFn, MacroArgs, MacroFn, MacroMeta } from "../macros.ts"


/**
 * parses the expansion of a macro that is defined in the document with the generator the function was created for,
 * as horizontal material; returns the output
 */
export type ParseFn = (source: string) => unknown

/** inserts LaTeX source into the input of the parser, where it is now; `name` is the macro it comes from */
export type InsertFn = (source: string, name: string) => void

/** which of \newcommand, \renewcommand, \providecommand */
export type DefinitionKind = "new" | "renew" | "provide"

/** the hooks of \AtBeginDocument and \AtEndDocument */
export type DocumentHook = "begindocument" | "enddocument"


declare module "./groups.ts" {
    interface StackItem {
        // the definitions that were replaced in this group, to restore them when the group ends:
        // macro name -> its definition in the document before (undefined if there was none)
        macros?: Map<string, MacroDef | undefined>
    }
}


// the macro that adds to the hook, for error messages
const hookName = (hook: DocumentHook) => hook === "begindocument" ? "\\AtBeginDocument" : "\\AtEndDocument"

// TeX's limit is much higher, but each nested parse needs stack
const MAX_PARSE_DEPTH = 100

// environments that are handled by the parser
const PARSER_ENVIRONMENTS = new Set([ "document", "comment" ])

// macros that are handled by the parser and are not in the macro table, and the ones the parser replaces \begin and
// \end of environments that are defined in the document by
const PARSER_MACROS = new Set([
    "begin", "end", "par", "newline", "verb", "symbol", "char", "value", "real", "endinput", "envbegin", "envend"
])

// a control word (\name) at the end of a string; an even number of backslashes before it are line breaks (\\)
export const ENDS_WITH_CONTROL_WORD = /(?:^|[^\\])(?:\\\\)*\\[a-zA-Z]+$/

// Append LaTeX source to LaTeX source. This is a concatenation of source text, whereas TeX concatenates tokens: so
// if a control word and a letter meet, a space keeps them apart (TeX's tokenizer skips spaces after a control word).
function join(source: string, piece: string): string
{
    return /^[a-zA-Z]/.test(piece) && ENDS_WITH_CONTROL_WORD.test(source) ? source + " " + piece : source + piece
}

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

// put the arguments in the place of the parameters
function substitute(parts: (string | number)[], args: string[]): string
{
    return parts.reduce<string>((source, part) => join(source, typeof part === "number" ? args[part - 1] : part), "")
}


// The arguments of a macro that is defined in the document are not parsed, they are the source text to put in the
// place of the parameters: the argument types of a macro with nargs arguments, the first one optional if it has a
// default
function argTypes(nargs: number, optional: string | undefined): MacroArgs
{
    return Array.from({ length: nargs }, (_, i) => i === 0 && optional !== undefined ? "r?" : "r")
}

// the values of the parameters: the arguments that were given, or the default of the optional one
function argValues(nargs: number, optional: string | undefined, given: (string | undefined)[]): string[]
{
    return Array.from({ length: nargs }, (_, i) => given[i] ?? (i === 0 ? optional : undefined) ?? "")
}


export function Expansion<TBase extends Constructor<GroupsAPI & MacroManagementAPI>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and handles the macros that are defined in the document (\newcommand etc.):
     * their body is LaTeX source. Like in TeX, the parser replaces such a macro by its expansion, the body with the
     * arguments in the place of the parameters, in its input, see expansion().
     *
     * A macro written in JavaScript may use one of them, like \section uses \thesection: then its expansion is parsed
     * on its own, see macro().
     */
    abstract class ExpansionMixin extends Base
    {
        // set by the parser: parses the expansion of a macro with this generator
        _parseFn: ParseFn | undefined

        // set by the parser: inserts source into its input
        _insertFn: InsertFn | undefined

        // the nested parses that are running (see _parse()), innermost last: the number of groups when each began
        _parses: number[] = []

        // the code of the hooks, in the order it was added; undefined once the hook is used
        _hooks: Record<DocumentHook, string[] | undefined> = { begindocument: [], enddocument: [] }


        override reset(): void
        {
            super.reset()
            this._parses = []
            this._hooks = { begindocument: [], enddocument: [] }
        }

        public setParseFn(fn: ParseFn): void
        {
            this._parseFn = fn
        }

        public setInsertFn(fn: InsertFn): void
        {
            this._insertFn = fn
        }

        // Is a right bracket just text here? Not in an optional argument, where it ends the argument; but the optional
        // argument that a nested parse runs in is none of its business.
        allowsRightBracket(): boolean
        {
            return this.rightBracketIsText(this._parses.at(-1))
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

        override exitGroup(kind?: GroupKind, by?: string): void
        {
            const replaced = this._stack.top.macros

            super.exitGroup(kind, by)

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
         * @param body the body, without comments, with the parameters #1 to #9
         */
        defineCommand(kind: DefinitionKind, name: string, nargs: number = 0, optional: string | undefined,
                      body: string): void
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

            this._define(name, nargs, optional, parts)
        }


        /**
         * \newenvironment, \renewenvironment: define the environment `name` with LaTeX source as the code
         * at its beginning and at its end. These are the macros \<name>, which takes the arguments, and
         * \end<name>.
         *
         * @param kind which of the two commands
         * @param name the name of the environment
         * @param nargs the number of arguments
         * @param optional the default of the first argument, which makes it an optional argument
         * @param begin the code at the beginning, with the parameters #1 to #9
         * @param end the code at the end, without parameters
         */
        defineEnvironment(kind: "new" | "renew", name: string, nargs: number = 0, optional: string | undefined,
                          begin: string, end: string): void
        {
            if (PARSER_ENVIRONMENTS.has(name))
                this.error(`environment ${name} cannot be redefined`)

            const defined = this.hasMacro(name)

            if (kind === "new" && (defined || this.hasMacro("end" + name)))
                this.error(`environment ${name} already defined, or \\${name} or \\end${name} is`)

            if (kind === "renew" && !defined)
                this.error(`environment ${name} undefined`)

            if (!Number.isInteger(nargs) || nargs < 0 || nargs > 9)
                this.error(`environment ${name}: the number of arguments has to be between 0 and 9`)

            const beginParts = splitBody(begin, nargs)
            if (typeof beginParts === "string")
                this.error(`illegal parameter ${beginParts} in the definition of the environment ${name}`)

            const endParts = splitBody(end, 0)
            if (typeof endParts === "string")
                this.error(`illegal parameter ${endParts} at the end of the environment ${name}: it has no arguments`)

            this._define(name, nargs, optional, beginParts)
            this._define("end" + name, 0, undefined, endParts)
        }

        // define the macro `name` with the body `parts` (see splitBody()): its expansion, and the function for the
        // macros written in JavaScript that use it (see macro())
        _define(name: string, nargs: number, optional: string | undefined, parts: (string | number)[]): void
        {
            const expansion: ExpansionFn = (...given) => substitute(parts, argValues(nargs, optional, given))

            const fn = (...given: (string | undefined)[]) => {
                const output = this._parse(name, expansion(...given))
                return output == undefined ? [] : [ output ]
            }

            this.newcommand(name, fn as MacroFn, { mode: "H", args: argTypes(nargs, optional), expansion })
        }


        //// expansion

        /**
         * The expansion of a macro that is defined in the document: LaTeX source, for the parser to put in the place
         * of the macro.
         *
         * @param name the name of the macro
         * @param args its arguments as the parser returns them: source text, undefined for an optional argument that
         *     was not given
         */
        expansion(name: string, args: (string | undefined)[]): string
        {
            const expansion = this._manager.expansion(name)
            if (!expansion)
                this.error(`\\${name} is not defined in the document`)

            return expansion(...args)
        }

        /**
         * Parse the expansion of a macro on its own, as horizontal material: for a macro written in JavaScript that
         * uses a macro defined in the document. This changes the state of the generator like the expansion in the
         * place of the macro would; errors in it are reported at the macro.
         *
         * @param name the name of the macro, for error messages
         * @returns the output: a node, or undefined if there is none
         */
        _parse(name: string, source: string): unknown
        {
            if (!this._parseFn)
                this.error(`\\${name} cannot be expanded: the parser is not set`)

            if (this._parses.length >= MAX_PARSE_DEPTH)
                this.error(`\\${name}: too many nested expansions (recursive macro?)`)

            // An end of line at the end of the source is just a space, like the one that follows it in a file - at the
            // end of the input, the parser would take it for the end of the paragraph; a single blank stays a space
            // there (see trailing_space in the grammar).
            source = source.replace(/[ \t\r\n]+$/, " ")

            // the nested parse sets its own functions
            const { _errorFn, _parseFn, _insertFn } = this

            this._parses.push(this._stack.size)

            let failed: string | undefined
            try {
                return this._parseFn(source)
            } catch (e) {
                // a syntax error of the nested parse: its location is a location in the expansion
                if (!(e instanceof Error && e.name === "SyntaxError" && "location" in e))
                    throw e

                // (said only once for each macro, for macros that expand to each other)
                const where = ` (in the expansion of \\${name})`
                failed = e.message.includes(where) ? e.message : e.message + where
            } finally {
                this._parses.pop()
                Object.assign(this, { _errorFn, _parseFn, _insertFn })
            }

            // report it as an error of the macro in the source
            this.error(failed)
        }


        //// hooks

        /**
         * \AtBeginDocument, \AtEndDocument: add LaTeX source to the hook. Like in <latex/>, code added to a hook that
         * is used already runs at once: the parser goes on with it.
         */
        addToHook(hook: DocumentHook, code: string): void
        {
            const hooked = this._hooks[hook]
            if (hooked) {
                hooked.push(code)
                return
            }

            if (!this._insertFn)
                this.error(`${hookName(hook)} cannot be used: the parser is not set`)

            this._insertFn(code, hookName(hook))
        }

        /**
         * Use the hook: the parser goes on with its code. It does this at \begin{document} and \end{document}.
         *
         * @returns whether there was code
         */
        useHook(hook: DocumentHook): boolean
        {
            const code = this._hooks[hook]?.reduce(join, "")

            // from now on, code added to the hook runs at once
            this._hooks[hook] = undefined

            if (!code)
                return false

            this.addToHook(hook, code)
            return true
        }
    }

    return ExpansionMixin
}

export type ExpansionAPI = InstanceType<ReturnType<typeof Expansion>>