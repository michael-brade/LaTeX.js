import { type Constructor } from "../util/mixin.ts"

import type { GroupsAPI, StackItem } from "./groups.ts"
import type { RGB } from "../types.ts"


/**
 * Inline attributes of a group: the font and the color of the text; in HTML, the font becomes CSS classes, and the
 * color a style
 */
export interface TextAttributes
{
    fontFamily?: string
    fontWeight?: string
    fontShape?: string
    fontSize?: string
    textDecoration?: string
    color?: RGB
}

/**
 * Attributes that are not inherited; set per group level where they are changed
 */
export type Alignment = string | null


declare module "./groups.ts" {
    interface StackItem {
        attrs: TextAttributes
        align: Alignment
        outerFontSize: string | undefined   // see _outerFontSize()
    }
}


export function Attributes<TBase extends Constructor<GroupsAPI>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and handles the text attributes (font, color, alignment) of the
     * current group.
     */
    abstract class AttributesMixin extends Base
    {
        // required, @see MacroManagementMixin.reset() explanation
        override reset(): void
        {
            super.reset()
        }


        // attributes are only copied to a new group if requested; alignment is set only
        // per level where it was changed
        override _newGroup(parent: StackItem | undefined, copyAttrs: boolean): StackItem
        {
            const item = super._newGroup(parent, copyAttrs)
            item.attrs = copyAttrs && parent ? { ...parent.attrs } : {}
            item.align = null
            item.outerFontSize = copyAttrs && parent ? parent.outerFontSize : this._activeAttributeValue("fontSize")
            return item
        }


        /// alignment

        setAlignment(align: Alignment): void
        {
            this._stack.top.align = align;
        }

        alignment(): Alignment
        {
            return this._stack.top.align;
        }


        /// font attributes

        // The getters return the attribute that was set in the current group, or that the group
        // copied from its parent; undefined if it is still the one of the surrounding text.

        setFontFamily(family: string): void
        {
            this._stack.top.attrs.fontFamily = family;
        }

        fontFamily(): string | undefined
        {
            return this._stack.top.attrs.fontFamily;
        }

        setFontWeight(weight: string): void
        {
            this._stack.top.attrs.fontWeight = weight;
        }

        fontWeight(): string | undefined
        {
            return this._stack.top.attrs.fontWeight;
        }

        setFontShape(shape: string): void
        {
            // \em toggles between italic and upright
            if (shape === "em")
                shape = this._activeAttributeValue("fontShape") === "it" ? "up" : "it";

            this._stack.top.attrs.fontShape = shape;
        }

        fontShape(): string | undefined
        {
            return this._stack.top.attrs.fontShape;
        }

        setFontSize(size: string): void
        {
            this._stack.top.attrs.fontSize = size;
        }

        fontSize(): string | undefined
        {
            return this._stack.top.attrs.fontSize;
        }

        // the font size of text in the current group as long as no size is set:
        // the size that was active when the group was entered, or rather the outermost of
        // the enclosing groups that copied the attributes
        _outerFontSize(): string
        {
            return this._stack.top.outerFontSize ?? "normalsize";
        }

        setTextDecoration(decoration: string): void
        {
            this._stack.top.attrs.textDecoration = decoration;
        }

        textDecoration(): string | undefined
        {
            return this._stack.top.attrs.textDecoration;
        }


        /// color

        // the color of the text (\color)
        setColor(color: RGB): void
        {
            this._stack.top.attrs.color = color;
        }

        color(): RGB | undefined
        {
            return this._stack.top.attrs.color;
        }


        // get the currently active value for a specific attribute, also taking into account inheritance
        // from parent groups; returns undefined if the attribute was never set
        _activeAttributeValue<K extends keyof TextAttributes>(attr: K): TextAttributes[K]
        {
            // the stack iterates from top to bottom: the first value found is the active one
            for (const level of this._stack)
                if (level.attrs[attr])
                    return level.attrs[attr];

            return undefined;
        }
    }

    return AttributesMixin
}

export type AttributesAPI = InstanceType<ReturnType<typeof Attributes>>
