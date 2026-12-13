import { type Constructor } from "../util/mixin.ts"

import type { GroupsAPI, StackItem } from "./groups.ts"
import type { MacroManagementAPI } from "./macro-management.ts"


/**
 * A list environment makes its items with this function: it is called at every \item with the label
 * being
 *  - undefined if there was none (\item ...),
 *  - [] if it was empty (\item[] ...)
 * and returns the function that is called with the content of the item when the item ends to create
 * the node(s) of the item.
 */
export type ItemFn = (label: unknown) => (content: unknown[]) => unknown

/**
 * A level of the output: the nodes that were created so far for something that is not complete yet
 *  - "root":    the document
 *  - "env":     a vertical mode environment
 *  - "item":    an item of a list environment
 *  - "capture": something that needs its output as a value, like a macro argument
 *  - "cell":    a cell of a table (see Tables)
 */
export interface Level {
    kind: "root" | "env" | "item" | "capture" | "cell"
    nodes: unknown[]

    /** env: the output of the environment's macro */
    before?: unknown[]
    /** env: the environment is a list, this makes its items */
    list?: ItemFn
    /** env: creates the node(s) of the list from its items when it ends */
    finishList?: (items: unknown[]) => unknown[]

    /** item: creates the item from its content */
    finish?: (content: unknown[]) => unknown
}


declare module "./groups.ts" {
    interface StackItem {
        // the name of the environment that began the group, with its star;
        // for a cell of a table: the environment of the table
        env?: string
        // the macro of the environment was executed: its arguments are parsed
        begun?: boolean
        // the environment was ended
        ended?: boolean
        // the output of the environment, if it is a vertical mode environment
        level?: Level
    }
}


export function Environments<TBase extends Constructor<GroupsAPI & MacroManagementAPI>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and handles the structure of the output: LaTeX environments,
     * and the items of lists.
     *
     * An environment is a group that executes the macro \<env> at its beginning and \end<env> at its end.
     * \begin and \end are executed independently of each other, and what is in between is not known as a
     * whole: a macro may begin an environment that another macro ends. So the output of everything that can
     * contain environments is collected here, in levels: what the parser creates is added to the innermost
     * level, emit(), and when an environment ends, its level becomes a node of the level around it.
     */
    abstract class EnvironmentsMixin extends Base
    {
        // the levels of output that are not complete yet, innermost last; the first one is the document
        _levels: Level[] = []


        override reset(): void
        {
            super.reset()
            this._levels = [{ kind: "root", nodes: [] }]
        }


        // output-specific, implemented by the concrete generator

        // can content be added to the node?
        abstract isContainer(node: unknown): boolean

        // add the content to the node
        abstract append(node: unknown, content: unknown[]): void

        // is the node vertical space between paragraphs (\vspace etc. in vertical mode)?
        abstract isVSpace(node: unknown): boolean


        //// output

        // add nodes to the output: to the content of what is innermost and not complete yet
        emit(...nodes: unknown[]): void
        {
            // a list is innermost only before its first item, where only vertical space is allowed
            const list = this._levels.at(-1)!.list

            for (const node of nodes.flat(Infinity)) {
                if (node == undefined)
                    continue

                // LaTeX: "Something's wrong--perhaps a missing \item"
                if (list && !this.isVSpace(node))
                    this.error("missing \\item: the content of a list has to be in its items")

                // the content of a list is its items: vertical space before the first one comes before the list,
                // which in LaTeX is the same
                this._levels.findLast(level => !level.list)!.nodes.push(node)
            }
        }

        // the number of levels of the output, see beginCapture()
        get outputLevels(): number
        {
            return this._levels.length
        }

        /**
         * Collect the output from here on, to get it as a value with endCapture().
         *
         * @param at collect it below the levels that were added since outputLevels was `at`: the cells of a table
         *      that began since (see the fragment_h rule)
         */
        beginCapture(at: number = this._levels.length): void
        {
            this._levels.splice(at, 0, { kind: "capture", nodes: [] })
        }

        // returns the output since beginCapture(); all environments have to be ended
        endCapture(): unknown[]
        {
            return this._endLevel("capture").nodes
        }

        // remove the innermost level, which has to be of the given kind
        _endLevel(kind: Level["kind"]): Level
        {
            const level = this._levels.at(-1)!

            if (level.kind !== kind) {
                // usually the groups, which have to be nested as well, report this first
                const env = this._levels.findLast(l => l.kind === "env")
                const name = [...this._stack].find(group => group.level === env)?.env

                this.error(name ? `\\begin{${name}} is not ended here` : "wrong nesting of environments")
            }

            return this._levels.pop()!
        }


        /**
         * The group of a macro argument: {} ("arg") or [] ("opt"). Its output is collected and returned
         * by endArgument(); everything that begins in the argument has to end there.
         */
        beginArgument(kind: "arg" | "opt"): void
        {
            this.enterGroup(false, kind)
            this.beginCapture()
        }

        endArgument(kind: "arg" | "opt"): unknown[]
        {
            this.exitGroup(kind)
            return this.endCapture()
        }


        // the end of the document environment: returns the output
        endDocument(): unknown[]
        {
            this.exitGroup("document")
            return this._endLevel("root").nodes
        }


        //// environments

        // \begin{envId}: start the environment
        // the macro \<envId> is executed by beginEnvironment(), once the parser has parsed its arguments
        begin(envId: string): void
        {
            if (!this.hasMacro(envId))
                this.error(`unknown environment: ${envId}`);

            // font declarations of the enclosing group stay active inside the environment
            this.enterGroup(true, "env");
            this._stack.top.env = envId;

            this._manager.beginArgs(envId);
        }

        // \begin{envId} or \begin{envId*}: the name is complete; returns the group of the environment
        environment(starred: boolean): StackItem
        {
            const group = this._stack.top

            if (starred)
                group.env += "*"

            return group
        }

        /**
         * Execute the macro of the environment that was begun, with its arguments.
         *
         * @param args the parsed arguments
         * @param vertical is it a vertical mode environment? Then it gets a level of output, and the output
         *      of the macro is kept until the environment ends
         * @returns the output of the macro of a horizontal mode environment, otherwise []
         */
        beginEnvironment(args: unknown[], vertical: boolean): unknown[]
        {
            const group = this._stack.top
            const name = group.env!.replace(/\*$/, "")

            group.begun = true

            if (!vertical)
                return this.macro(name, args, false)

            // first the level, then the macro: it may begin further environments, or a list
            const level: Level = { kind: "env", nodes: [] }
            group.level = level
            this._levels.push(level)

            level.before = this.macro(name, args, false)
            return []
        }

        /**
         * Does an \end end an environment here? Not while the arguments of the innermost environment are
         * parsed: an environment whose macro takes the content as an argument (like picture) has it ended by
         * its \end.
         */
        endsEnvironment(): boolean
        {
            for (const group of this._stack)
                if (group.kind === "env")
                    return !!group.begun

            return true
        }

        /**
         * \end{id}: end the environment.
         *
         * Like in LaTeX, first the macro \end<id> is executed, which may end environments that the macro
         * \<id> began; only then the environment that is innermost has to be the one to end.
         *
         * A vertical mode environment is added to the output: if its macro created a node that can have
         * content, its content is added to the last one of those, otherwise it follows the nodes of the macro.
         *
         * @param id the name of the environment, with its star
         * @returns the output of the macro \end<id> of a horizontal mode environment
         */
        end(id: string): unknown[]
        {
            const name = id.replace(/\*$/, "")
            const after = this.hasMacro("end" + name) ? this.macro("end" + name, [], false) : []

            const group = this._stack.top
            const by = `\\end{${id}}`

            if (group.kind !== "env")
                this.exitGroup("env", by)           // reports the error

            if (group.env !== id)
                this.error(`\\begin{${group.env}} ended by ${by}`)

            // the output is completed in the group of the environment, e.g. with its alignment
            let nodes = after

            if (group.level) {
                // the last item of a list
                if (this._levels.at(-1)!.kind === "item" && this._levels.at(-2) === group.level)
                    this._endItem()

                const level = this._endLevel("env")
                const before = level.finishList ? level.finishList(level.nodes) : level.before ?? []
                const container = before.at(-1)

                if (level.finishList || level.nodes.length === 0) {
                    nodes = [ ...before, ...after ]
                } else if (container != undefined && this.isContainer(container)) {
                    this.append(container, level.nodes)
                    nodes = [ ...before, ...after ]
                } else {
                    nodes = [ ...before, ...level.nodes, ...after ]
                }
            }

            this.exitGroup("env", by)
            group.ended = true

            if (!group.level)
                return nodes

            this.emit(nodes)
            return []
        }


        //// lists

        /**
         * The environment that is beginning is a list. To be called by the macro of the environment.
         *
         * @param item called at every \item to make the item, see ItemFn
         * @param list called with all the items when the list ends, returns the node(s) of the list
         */
        beginList(item: ItemFn, list: (items: unknown[]) => unknown[]): void
        {
            const level = this._levels.at(-1)!

            if (level.kind !== "env" || level.before)
                this.error("a list has to be a vertical mode environment")

            level.list = item
            level.finishList = list
        }

        /**
         * \item[label]: end the current item of the innermost list, and begin a new one
         *
         * @param label the label as the parser returns it, see ItemFn
         */
        item(label: unknown): void
        {
            if (this._levels.at(-1)!.kind === "item")
                this._endItem()

            const list = this._levels.at(-1)!

            // LaTeX: "Lonely \item--perhaps a missing list environment"
            if (!list.list)
                this.error("lonely \\item: it has to be in a list, and not in another environment in the list")

            this._levels.push({ kind: "item", nodes: [], finish: list.list(label) })
        }

        _endItem(): void
        {
            const item = this._endLevel("item")
            const nodes = [ item.finish!(item.nodes) ].flat(Infinity).filter(node => node != undefined)

            this._levels.at(-1)!.nodes.push(...nodes)
        }
    }

    return EnvironmentsMixin
}

export type EnvironmentsAPI = InstanceType<ReturnType<typeof Environments>>
