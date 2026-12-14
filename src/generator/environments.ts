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

/** a list that is not ended yet, see beginList() */
export interface List {
    /** makes the items */
    item: ItemFn
    /** creates the node(s) of the list from its items when it ends */
    finish: (items: unknown[]) => unknown[]

    /** vertical space before the first item: it comes before the list, which in LaTeX is the same */
    before: unknown[]
    /** creates the current item from its content */
    current?: (content: unknown[]) => unknown
}


declare module "./groups.ts" {
    interface StackItem {
        // the name of the environment that began the group, with its star;
        // for a cell of a table: the environment of the table
        env?: string
        // the macro of the environment was executed: its arguments are parsed
        begun?: boolean
        // it is a vertical mode environment
        vertical?: boolean
        // the environment is a list: how it makes its items (the list of Lengths is something else)
        items?: List
    }
}


// the nodes in content, which may be nested arrays, without the missing ones
export function nodes(content: unknown): unknown[]
{
    return [content].flat(Infinity).filter(node => node != undefined)
}


export function Environments<TBase extends Constructor<GroupsAPI & MacroManagementAPI>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and handles LaTeX environments, and the items of lists.
     *
     * An environment is a group that executes the macro \<env> at its beginning and \end<env> at its end. The parser
     * parses the content of a vertical mode environment, and its \end, and the generator puts its output together,
     * see end().
     */
    abstract class EnvironmentsMixin extends Base
    {
        // required, @see MacroManagementMixin.reset() explanation
        override reset(): void
        {
            super.reset()
        }


        // output-specific, implemented by the concrete generator

        // can content be added to the node?
        abstract isContainer(node: unknown): boolean

        // add the content to the node
        abstract append(node: unknown, content: unknown[]): void

        // is the node vertical space between paragraphs (\vspace etc. in vertical mode)?
        abstract isVSpace(node: unknown): boolean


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
         * @param vertical is it a vertical mode environment? Then the parser parses its content, see end()
         * @returns the output of the macro
         */
        beginEnvironment(args: unknown[], vertical: boolean): unknown[]
        {
            const group = this._stack.top
            const name = group.env!.replace(/\*$/, "")

            group.begun = true
            group.vertical = vertical

            return this.macro(name, args, false)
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
         * Like in LaTeX, first the macro \end<id> is executed, which may end what the macro \<id> began (like a
         * table); only then the environment that is innermost has to be the one to end.
         *
         * The output of a vertical mode environment is put together here, in its group: if its macro created a node
         * that can have content, its content is added to the last one of those, otherwise it follows the nodes of the
         * macro. A list makes its node(s) from its items.
         *
         * @param id the name of the environment, with its star
         * @param before the output of the macro \<id> of a vertical mode environment
         * @param content the content of a vertical mode environment: its paragraphs, or the items of a list
         * @returns the output of the environment: of a horizontal mode environment, only the one of \end<id>
         */
        end(id: string, before: unknown[] = [], content: unknown[] = []): unknown[]
        {
            const name = id.replace(/\*$/, "")
            const after = this.hasMacro("end" + name) ? this.macro("end" + name, [], false) : []

            const group = this._stack.top
            const by = `\\end{${id}}`

            if (group.kind !== "env")
                this.exitGroup("env", by)           // reports the error

            if (group.env !== id)
                this.error(`\\begin{${group.env}} ended by ${by}`)

            let output = after

            if (group.items) {
                output = [ ...before, ...group.items.before, ...group.items.finish(nodes(content)), ...after ]
            } else if (group.vertical) {
                const inner = nodes(content)
                const container = before.at(-1)

                if (inner.length === 0) {
                    output = [ ...before, ...after ]
                } else if (container != undefined && this.isContainer(container)) {
                    this.append(container, inner)
                    output = [ ...before, ...after ]
                } else {
                    output = [ ...before, ...inner, ...after ]
                }
            }

            this.exitGroup("env", by)
            return output
        }


        /**
         * \begin{name} of an environment that is defined in the document: the parser replaces it by
         * \envbegin{name}\name (see expand in the grammar), so this only begins the group of the environment.
         */
        envbegin(name: string): void
        {
            this.enterGroup(true, "env")
            this._stack.top.env = name
            this._stack.top.begun = true
        }

        // \end{name} of an environment that is defined in the document, which the parser replaces by \endname\envend{name}
        envend(name: string): void
        {
            const group = this._stack.top
            const by = `\\end{${name}}`

            if (group.kind === "env" && group.env !== name)
                this.error(`\\begin{${group.env}} ended by ${by}`)

            this.exitGroup("env", by)
        }


        //// lists

        /**
         * The environment that is beginning is a list. To be called by the macro of the environment.
         *
         * @param item called at every \item to make the item, see ItemFn
         * @param finish called with all the items when the list ends, returns the node(s) of the list
         */
        beginList(item: ItemFn, finish: (items: unknown[]) => unknown[]): void
        {
            const group = this._stack.top

            if (group.kind !== "env" || !group.vertical)
                this.error("a list has to be a vertical mode environment")

            group.items = { item, finish, before: [] }
        }

        // is the innermost group a list? Then an \item begins its next item.
        inList(): boolean
        {
            return !!this._stack.top.items
        }

        /**
         * \item[label]: begin the next item of the list; the parser parses its content and ends it with endItem().
         *
         * @param label the label as the parser returns it, see ItemFn
         */
        item(label: unknown): void
        {
            const list = this._stack.top.items

            // LaTeX: "Lonely \item--perhaps a missing list environment"
            if (!list)
                this.error("lonely \\item: it has to be in a list, and not in another environment in the list")

            list.current = list.item(label)
        }

        // the current item of the list ends: returns its node(s)
        endItem(content: unknown[]): unknown
        {
            // (if the content did not end a group it began, what follows reports that)
            const list = this._stack.top.items
            const current = list?.current

            if (list)
                list.current = undefined

            return current?.(nodes(content))
        }

        /**
         * Output of the list before its first item: only vertical space is allowed there.
         * LaTeX: "Something's wrong--perhaps a missing \item"
         */
        beforeItems(output: unknown): void
        {
            for (const node of nodes(output)) {
                if (!this.isVSpace(node))
                    this.error("missing \\item: the content of a list has to be in its items")

                this._stack.top.items?.before.push(node)
            }
        }
    }

    return EnvironmentsMixin
}

export type EnvironmentsAPI = InstanceType<ReturnType<typeof Environments>>