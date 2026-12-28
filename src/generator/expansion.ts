import { type Constructor } from "../util/mixin.ts"

import type { GroupKind, GroupsAPI } from "./groups.ts"
import type { MacroManagementAPI } from "./macro-management.ts"
import type { MacroDef } from "../macro-manager.ts"
import type { MacroArgs, MacroFn, MacroMeta, RawBody } from "../macros.ts"


/** the start rules of the parser for the expansion of a macro: horizontal or vertical material */
export type FragmentRule = "fragment_h" | "fragment_v"

/** parses a piece of LaTeX source with the generator the function was created for; returns the output */
export type ParseFragmentFn = (source: string, startRule: FragmentRule) => unknown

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
const hookName = (hook: DocumentHook) => hook === "begindocument" ? "AtBeginDocument" : "AtEndDocument"

// TeX's limit is much higher, but each level of expansion is a nested parse, which needs stack
const MAX_EXPANSION_DEPTH = 100

// environments that are handled by the parser
const PARSER_ENVIRONMENTS = new Set([ "document", "comment" ])

// macros that are handled by the parser and are not in the macro table
const PARSER_MACROS = new Set([
    "begin", "end", "par", "newline", "verb", "symbol", "char", "value", "real", "endinput"
])

// a control word (\name) at the end of a string; an even number of backslashes before it are line breaks (\\)
const ENDS_WITH_CONTROL_WORD = /(?:^|[^\\])(?:\\\\)*\\[a-zA-Z]+$/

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
     * This mixin is part of the generator and handles the macros that are defined in the document
     * (\newcommand etc.): their body is LaTeX source, and they are expanded by parsing the body, with
     * the arguments in the place of the parameters, with a nested run of the parser that shares this
     * generator and all its state.
     *
     * Limits, compared to TeX: the expansion is parsed on its own, so
     *  - a macro at its end cannot take its arguments from the text after the expansion; but groups and
     *    environments may begin in one expansion and end in another one, or in the document;
     *  - a macro is either horizontal or vertical material, see _bodyMode().
     */
    abstract class ExpansionMixin extends Base
    {
        // set by the parser: parses a fragment with this generator
        _parseFragment: ParseFragmentFn | undefined

        // the expansions currently being parsed, innermost last: the number of groups when each one began
        _expansions: number[] = []

        // the macros whose mode is currently being determined, to end the recursion of recursive macros
        _classifying = new Set<string>()

        // the code of the hooks, in the order it was added; undefined once the hook is used
        _hooks: Record<DocumentHook, string[] | undefined> = { begindocument: [], enddocument: [] }


        override reset(): void
        {
            super.reset()
            this._expansions = []
            this._classifying.clear()
            this._hooks = { begindocument: [], enddocument: [] }
        }

        public setParseFn(fn: ParseFragmentFn): void
        {
            this._parseFragment = fn
        }


        // Is a right bracket just text here? Not in an optional argument, where it ends the argument; but
        // the optional argument that a macro is expanded in is none of the expansion's business.
        allowsRightBracket(): boolean
        {
            return this.rightBracketIsText(this._expansions.at(-1))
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
         * @param body the body as the parser returns it (argument type "rb"): its source, with the parameters #1 to #9,
         *             and what decides its mode, see _bodyMode()
         */
        defineCommand(kind: DefinitionKind, name: string, nargs: number = 0, optional: string | undefined,
                      body: RawBody): void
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

            const parts = splitBody(body[0], nargs)
            if (typeof parts === "string")
                this.error(`illegal parameter ${parts} in the definition of \\${name}`)

            const args = argTypes(nargs, optional)
            const bodyMode = () => this._bodyMode(name, body)

            const fn = (...given: (string | undefined)[]) => {
                const result = this.expand(name, substitute(parts, argValues(nargs, optional, given)), bodyMode())

                return result == undefined ? [] : [ result ]
            }

            // the mode depends on the macros used in the body, which may be (re)defined later
            this.newcommand(name, fn as MacroFn, { get mode() { return bodyMode() }, args, expansion: true })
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
         * @param begin the code at the beginning, with the parameters #1 to #9 (argument type "rb", like the
         *              body of defineCommand())
         * @param end the code at the end, without parameters (argument type "rb")
         */
        defineEnvironment(kind: "new" | "renew", name: string, nargs: number = 0, optional: string | undefined,
                          begin: RawBody, end: RawBody): void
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

            const beginParts = splitBody(begin[0], nargs)
            if (typeof beginParts === "string")
                this.error(`illegal parameter ${beginParts} in the definition of the environment ${name}`)

            const endParts = splitBody(end[0], 0)
            if (typeof endParts === "string")
                this.error(`illegal parameter ${endParts} at the end of the environment ${name}: it has no arguments`)

            const args = argTypes(nargs, optional)

            // an environment has one mode: it is a vertical mode environment if any of its code is vertical
            const mode = (): "H" | "V" =>
                this._bodyMode(name, begin) === "V" || this._bodyMode("end" + name, end) === "V" ? "V" : "H"

            const beginFn = (...given: (string | undefined)[]) => {
                const result = this.expand(name, substitute(beginParts, argValues(nargs, optional, given)), mode())

                return result == undefined ? [] : [ result ]
            }

            const endFn = () => {
                const result = this.expand("end" + name, substitute(endParts, []), mode())

                return result == undefined ? [] : [ result ]
            }

            this.newcommand(name, beginFn as MacroFn, { get mode() { return mode() }, args, expansion: true })
            this.newcommand("end" + name, endFn as MacroFn, { get mode() { return mode() }, expansion: true })
        }


        /**
         * The mode of a macro with the given body. TeX changes modes while it executes a macro; here, the
         * body is either
         *  - vertical material ("V"), a sequence of paragraphs: if it contains, outside of groups, a paragraph
         *    break (the parser determined that already, see RawBody), a vertical mode macro, or the beginning or
         *    end of a vertical mode environment;
         *  - or horizontal material ("H"), part of the paragraph it is used in, otherwise.
         *
         * The parser found the macros of the body, but whether they are vertical mode macros is only known now,
         * when the body is used: they may have been (re)defined since.
         */
        _bodyMode(name: string, [, mode, macros]: RawBody): "H" | "V"
        {
            if (mode === "V")
                return "V"

            // a macro that uses itself
            if (this._classifying.has(name))
                return "H"

            this._classifying.add(name)
            try {
                return macros.some(macro => this._manager.isVmode(macro)) ? "V" : "H"
            } finally {
                this._classifying.delete(name)
            }
        }


        //// hooks

        /**
         * \AtBeginDocument, \AtEndDocument: add LaTeX source to the hook, to be parsed when it is used. Like in
         * <latex/>, code added to a hook that is used already runs at once, in the mode it is used in.
         *
         * @param mode the current mode: parse the code as horizontal ("H") or vertical ("V") material if it runs at once
         * @returns the output if the code ran at once as horizontal material
         */
        addToHook(hook: DocumentHook, code: string, mode: "H" | "V"): unknown[]
        {
            const hooked = this._hooks[hook]
            if (hooked) {
                hooked.push(code)
                return []
            }

            const result = this.expand(hookName(hook), code, mode)
            return result == undefined ? [] : [ result ]
        }

        /**
         * Use the hook: parse its code in the order it was added, as vertical material, like the body of a macro
         * (see expand()). The parser does this at \begin{document} and \end{document}.
         */
        useHook(hook: DocumentHook): void
        {
            const code = this._hooks[hook] ?? []

            // from now on, code added to the hook runs at once
            this._hooks[hook] = undefined

            for (const c of code)
                this.expand(hookName(hook), c, "V")
        }


        //// expansion

        /**
         * Expand a macro: parse the source of its expansion, which changes the state of this generator like
         * the same source in the place of the macro would.
         *
         * @param name the name of the macro, for error messages
         * @param source the source to parse
         * @param mode parse horizontal ("H") or vertical ("V") material
         * @returns the output of horizontal material: a node, or undefined if there is none; vertical
         *      material is added to the output of the generator (see emit()), because it may begin an
         *      environment without ending it, or the other way round
         */
        expand(name: string, source: string, mode: "H" | "V"): unknown
        {
            if (!this._parseFragment)
                this.error(`\\${name} cannot be expanded: the parser is not set`)

            if (this._expansions.length >= MAX_EXPANSION_DEPTH)
                this.error(`\\${name}: too many nested expansions (recursive macro?)`)

            // An end of line at the end of the source is just a space, like the one that follows it in a file - at the
            // end of the input, the parser would take it for the end of the paragraph; a single blank stays a space
            // there (see trailing_space in the grammar).
            if (mode === "H")
                source = source.replace(/[ \t\r\n]+$/, " ")

            // the nested parse sets its own error function
            const errorFn = this._errorFn

            this._expansions.push(this._stack.size)

            let failed: string | undefined
            try {
                return this._parseFragment(source, mode === "V" ? "fragment_v" : "fragment_h")
            } catch (e) {
                // a syntax error of the nested parse: its location is a location in the expansion
                if (!(e instanceof Error && e.name === "SyntaxError" && "location" in e))
                    throw e

                // (said only once for each macro, for macros that expand to each other)
                const where = ` (in the expansion of \\${name})`
                failed = e.message.includes(where) ? e.message : e.message + where
            } finally {
                this._expansions.pop()
                this._errorFn = errorFn
            }

            // report it as an error of the macro in the source
            this.error(failed)
        }


        /**
         * Expand a macro without arguments as part of another macro, e.g. \thesection in \thesubsection. The
         * current attributes aren't added to the result, the expansion of the outer macro does that.
         */
        nestedMacro(name: string): any[]
        {
            this.enterGroup()
            const nodes = this.macro(name)
            this.exitGroup()

            return nodes
        }
    }

    return ExpansionMixin
}

export type ExpansionAPI = InstanceType<ReturnType<typeof Expansion>>
