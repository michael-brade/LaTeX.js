import Stack from "../util/stack.ts";
import { type Constructor } from "../util/mixin.ts"

import { Core } from "./core.ts"


/**
 * What a group was begun by, which determines what can end it:
 *  - "root":     the state outside of all groups, never ended
 *  - "document": the document environment
 *  - "brace":    { or \bgroup, ended by } or \egroup
 *  - "semi":     \begingroup, ended by \endgroup
 *  - "env":      \begin{env}, ended by \end{env}
 *  - "arg":      the {} of a macro argument, ended by the parser at the end of the argument
 *  - "opt":      the [] of an optional macro argument, likewise
 *  - "cell":     a cell of a table, ended by &, \\, or the end of the table
 *  - "internal": a group that a macro written in JavaScript needs while it works
 */
export type GroupKind = "root" | "document" | "brace" | "semi" | "env" | "arg" | "opt" | "cell" | "internal"


/**
 * The group-local state, one item per group level. Groups itself only knows what kind of group it is:
 * each mixin with group-local state adds its own slice by module augmentation, e.g.
 *
 *     declare module "./groups.ts" {
 *         interface StackItem { lengths: Map<string, Length> }
 *     }
 *
 * and initializes it by overriding _newGroup().
 */
export interface StackItem {
    kind: GroupKind
    // the values that were set in this group with setLocal(), if any
    locals?: Map<string | symbol, unknown>
}


// what began the group and what is expected to end it, for error messages
function begunBy(group: StackItem): string
{
    switch (group.kind) {
        case "document":    return "\\begin{document}"
        case "brace":       return "{"
        case "semi":        return "\\begingroup"
        case "env":         return `\\begin{${(group as { env?: string }).env}}`
        case "cell": {
            const env = (group as { env?: string }).env
            return env ? `\\begin{${env}}` : "a table"
        }
        case "arg":         return "the { of an argument"
        case "opt":         return "the [ of an optional argument"
        default:            return "a macro"
    }
}

function endedBy(kind: GroupKind): string
{
    switch (kind) {
        case "document":    return "the end of the document"
        case "brace":       return "}"
        case "semi":        return "\\endgroup"
        case "env":         return "\\end"
        case "arg":         return "the } of an argument"
        case "opt":         return "the ] of an optional argument"
        case "cell":        return "the end of a cell of a table"
        default:            return "the end of a macro"
    }
}


export function Groups<TBase extends Constructor<Core>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and handles the LaTeX group state.
     */
    abstract class GroupsMixin extends Base
    {
        // stack for local variables and attributes - entering a group adds another entry,
        // leaving a group removes the top entry
        _stack = new Stack<StackItem>();


        override reset(): void
        {
            super.reset()

            this._stack.clear()
            this._stack.push(this._newGroup(undefined, false))
            this._stack.top.kind = "root"
        }


        /**
         * Create the stack item for a new group. Mixins with group-local state override this,
         * call super, and initialize their slice of the item.
         *
         * @param parent the enclosing group's item, undefined for the outermost group
         * @param copyAttrs whether the new group inherits the attributes of the parent
         */
        _newGroup(parent: StackItem | undefined, copyAttrs: boolean): StackItem
        {
            // the slices are added by the overrides
            return { kind: "internal" } as StackItem
        }


        /**
         * Start a new group.
         *
         * @param copyAttrs whether the group inherits the attributes of the enclosing group
         * @param kind what begins the group; it can only be ended by its counterpart
         */
        enterGroup(copyAttrs: boolean = false, kind: GroupKind = "internal"): void
        {
            const group = this._newGroup(this._stack.top, copyAttrs)
            group.kind = kind
            this._stack.push(group)
        }

        /**
         * End the current group. Groups have to be nested properly: it is an error if the current group is
         * not of the given kind, i.e., if it was begun by something else.
         *
         * @param kind what ends the group
         * @param by how to call it in the error message, if not by the default of its kind
         */
        exitGroup(kind: GroupKind = "internal", by: string = endedBy(kind)): void
        {
            const top = this._stack.top

            if (top.kind === "root")
                this.error(`${by}: there is no group to end here`);

            if (top.kind !== kind)
                this.error(`${begunBy(top)} ended by ${by}`);

            this._stack.pop();
        }

        // the current group
        get group(): StackItem
        {
            return this._stack.top
        }

        // the current group is of the given kind
        inGroup(kind: GroupKind): boolean
        {
            return this._stack.top.kind === kind
        }


        /**
         * Set a value that is local to the current group, e.g. the state of a package: like a definition in LaTeX, it
         * lasts until the end of the group, and the groups inside it see it too, whether they copy the attributes or
         * not.
         *
         * @param key the name of the value; to avoid clashes, begin it with the name of the package, or use a symbol
         */
        setLocal(key: string | symbol, value: unknown): void
        {
            (this._stack.top.locals ??= new Map()).set(key, value)
        }

        /**
         * Set a value for all groups, like \global in LaTeX: it replaces the values that the current group and the
         * groups around it have set, and it lasts after them.
         *
         * @param key see setLocal()
         */
        setGlobal(key: string | symbol, value: unknown): void
        {
            // the stack iterates from the top, so the last group is the outermost one, which never ends
            let outermost = this._stack.top
            for (const group of this._stack) {
                group.locals?.delete(key)
                outermost = group
            }

            (outermost.locals ??= new Map()).set(key, value)
        }

        /**
         * The group-local value of the key: the one of the current group, or else of the innermost group around it that
         * set the key; undefined if no group set it.
         */
        local(key: string | symbol): unknown
        {
            for (const group of this._stack)
                if (group.locals?.has(key))
                    return group.locals.get(key)

            return undefined
        }


        /**
         * A } in the text: it ends the current group if that was begun by a {. Returns false if the } is not
         * part of the text, but the end of the macro argument that is being parsed.
         */
        endBraceGroup(): boolean
        {
            if (this._stack.top.kind === "brace") {
                this.exitGroup("brace")
                return true
            }

            // groups that are not ended yet: is there a { before the argument begins?
            for (const group of this._stack) {
                if (group.kind === "arg")
                    return false

                // wrong nesting: the group is ended by something else first
                if (group.kind === "brace")
                    this.exitGroup("brace")

                if (group.kind === "document" || group.kind === "opt" || group.kind === "root")
                    break
            }

            this.error("extra }: there is no group to end here")
        }

        /**
         * Is a ] just text here? Not in an optional argument, where it is the end of the argument - unless
         * it is inside of a group there.
         *
         * @param depth only look at the groups above this many groups
         */
        rightBracketIsText(depth: number = 0): boolean
        {
            let n = this._stack.size

            for (const group of this._stack) {
                if (n-- <= depth)
                    break

                if (group.kind === "opt")
                    return false

                if (group.kind !== "semi" && group.kind !== "internal")
                    break
            }

            return true
        }
    }

    return GroupsMixin
}

export type GroupsAPI = InstanceType<ReturnType<typeof Groups>>
