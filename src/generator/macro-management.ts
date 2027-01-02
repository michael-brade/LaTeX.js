import { type Constructor } from "../util/mixin.ts"

import { Core } from "./core.ts"
import { MacroManager } from "../macro-manager.ts"
import type { MacroFn, MacroMeta } from "../macros.ts"


export function MacroManagement<TBase extends Constructor<Core>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and gives access to the macros: it owns the MacroManager
     * and expands macros into output.
     */
    abstract class MacroManagementMixin extends Base
    {
        // the MacroManager will be connected to the complete generator in the Generator constructor
        _manager = new MacroManager()


        // undefined macros that were ignored, see undefinedMacro()
        _undefinedMacros = new Set<string>()


        // declaring reset() here also makes the emitted .d.ts declare it as a
        // method; otherwise it is inherited from the intersection of the mixin APIs in the type constraint
        // above and is emitted as "reset: (() => void) & (() => void) & (() => void);", and
        // Generator's "override reset()" then fails (TS2425)
        override reset(): void
        {
            super.reset()
            this._undefinedMacros.clear()
            // the MacroManager is reset by the Generator, after all other mixins have reset their state
        }


        get macroManager(): MacroManager
        {
            return this._manager
        }


        // output-specific, implemented by the concrete generator
        // TODO: looks ugly here, but needed by macro()
        abstract createText(text: string | String): unknown
        abstract addAttributes(node: unknown): unknown


        hasMacro(name: string): boolean
        {
            return !!this._manager.hasMacro(name)
        }

        // the document uses a macro that is not defined: this is an error, or, with the option ignoreUndefinedMacros,
        // a warning the first time
        undefinedMacro(name: string): void
        {
            if (!this.options.ignoreUndefinedMacros)
                this.error(`unknown macro: \\${name}`)

            if (this._undefinedMacros.has(name))
                return

            this._undefinedMacros.add(name)
            console.warn(`warning: unknown macro \\${name} ignored`)
        }

        /**
         * "execute" (expand) a macro with the given (parsed) arguments
         * @param name the macro's name to expand
         * @param [args=[]] macro's parsed arguments as array
         * @param [addAttributes=true] add the current attributes to the nodes of the result;
         *    environments don't: the text inside is created in the environment's group
         *    and gets its attributes there
         */
        macro(name: string, args: unknown[] = [], addAttributes: boolean = true): any[]
        {
            const macroFn = this._manager.macroFn(name);
            if (!macroFn)
                this.error(`no such macro: \\${name}`);

            // the output of an expansion already has its attributes, the parser created it
            if (this._manager.isExpansion(name))
                addAttributes = false

            // a macro returns an array, or nothing if it only changes state
            return (macroFn(...args) ?? [])
                // filter undefined/null elements
                .filter((x: any) => x != undefined)
                .map((x: any) => {
                    // if an element of the macro's result is a string, create text
                    if (typeof x === 'string' || x instanceof String)
                        return this.createText(x);

                    // otherwise, check if we have to add the current attributes to the node
                    return addAttributes ? this.addAttributes(x) : x;
                });
        }

        // define a macro in the document with a function; it overrides all packages
        // (for a macro with LaTeX source as its body see defineCommand())
        newcommand(name: string, fn: MacroFn, meta?: MacroMeta): void
        {
            this._manager.define(name, fn, meta)
        }
    }

    return MacroManagementMixin
}

export type MacroManagementAPI = InstanceType<ReturnType<typeof MacroManagement>>
