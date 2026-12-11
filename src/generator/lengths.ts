import { type Constructor } from "../util/mixin.ts"

import type { GroupKind, GroupsAPI, StackItem } from "./groups.ts"
import { Length } from "../types.ts"


declare module "./groups.ts" {
    interface StackItem
    {
        // the lengths visible in this group; shared with the parent's map or a snapshot until a length is set here
        lengths: Map<string, Length>
        // true once `lengths` is this group's own copy (copy-on-write)
        ownsLengths: boolean
        // the list that was started in this group (its environment): its depth and its lengths at the start
        list?: ListStart
    }
}


/** the start of a paragraph: the classes of the paragraph, and the lengths, see Generator.leaveVmode() */
export interface ParagraphStart
{
    classes: string
    lengths: ReadonlyMap<string, Length>
}

/** the lengths of a list at its start, see Generator.startList() */
export interface ListStart
{
    depth: number
    lengths: ReadonlyMap<string, Length>
}


export function Lengths<TBase extends Constructor<GroupsAPI>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and handles LaTeX lengths. Lengths are local to a group,
     * so they depend on the Groups mixin and are stored in the group stack.
     *
     * Most groups never set a length, so a new group shares its parent's map and only copies it
     * on the first write (copy-on-write); reads are always a single lookup.
     *
     * The default values of the lengths are part of the stylesheets, so lengths that are set in the document
     * (after \begin{document}) have to be written to the elements that use them, see changedLengths().
     */
    abstract class LengthsMixin extends Base
    {
        // true after \begin{document} to record length changes in _changedLengths
        _inDocument = false

        // the lengths that were set after \begin{document}
        _changedLengths = new Set<string>()

        // the lengths maps that were returned by currentLengths(): they must not be changed anymore
        _frozenLengths = new WeakSet<Map<string, Length>>()

        /**
         * The start of the current paragraph, which is where TeX reads \parindent and \parskip: its first horizontal
         * material, or \noindent. Until then, it is in vertical mode, and this is undefined.
         */
        paragraphStart: ParagraphStart | undefined


        override reset(): void
        {
            super.reset()

            this._inDocument = false
            this._changedLengths.clear()
            this._frozenLengths = new WeakSet()
            this.paragraphStart = undefined
        }

        override enterGroup(copyAttrs: boolean = false, kind: GroupKind = "internal"): void
        {
            super.enterGroup(copyAttrs, kind)

            if (kind === "document")
                this._inDocument = true
        }

        // lengths are local to a group: a new group starts with (a view of) the parent's lengths
        override _newGroup(parent: StackItem | undefined, copyAttrs: boolean): StackItem
        {
            const item = super._newGroup(parent, copyAttrs)
            item.lengths = parent?.lengths ?? new Map()
            item.ownsLengths = !parent
            item.list = undefined
            return item
        }

        // the lengths map of the current group for writing: copies a shared or frozen map on the first write
        _writableLengths(): Map<string, Length>
        {
            const top = this._stack.top
            if (!top.ownsLengths || this._frozenLengths.has(top.lengths)) {
                top.lengths = new Map(top.lengths)
                top.ownsLengths = true
            }
            return top.lengths
        }

        newLength(l: string): void
        {
            if (this.hasLength(l))
                this.error(`length ${l} already defined!`);

            this._writableLengths().set(l, new Length(this, 0, "sp"));
        }

        hasLength(l: string): boolean
        {
            return this._stack.top.lengths.has(l);
        }

        setLength(id: string, length: Length): void
        {
            if (!this.hasLength(id))
                this.error(`no such length: ${id}`);

            this._writableLengths().set(id, length);

            if (this._inDocument)
                this._changedLengths.add(id);
        }

        length(l: string): Length
        {
            if (!this.hasLength(l))
                this.error(`no such length: ${l}`);

            // console.log("get length: #{l} -> #{}");
            return this._stack.top.lengths.get(l)!;
        }

        /**
         * The current lengths; setting a length later doesn't change them. Used for elements that LaTeX starts
         * before they can be created, like a paragraph, which uses \parindent at its start.
         */
        currentLengths(): ReadonlyMap<string, Length>
        {
            // the next write to this map, in this group or in the one it is shared with, has to copy it
            this._frozenLengths.add(this._stack.top.lengths)
            return this._stack.top.lengths
        }

        // a new paragraph follows, which hasn't started yet
        enterVmode(): void
        {
            this.paragraphStart = undefined
        }

        // start the paragraph, if it hasn't started yet (like \leavevmode), with the given classes (e.g. "noindent")
        leaveVmode(classes: string = ""): void
        {
            this.paragraphStart ??= { classes, lengths: this.currentLengths() }
        }

        inVmode(): boolean
        {
            return this.paragraphStart === undefined
        }

        /**
         * Those of the given lengths that were set in the document, with their values in lengths (default: the
         * current lengths). Their defaults (the values at \begin{document}) are part of the stylesheets, so an
         * element that uses them needs these values.
         *
         * Once set in the document, a length is returned even if it has its default value again, so that an
         * element never takes a changed value from an element around it that was created later.
         */
        changedLengths(names: Iterable<string>, lengths: ReadonlyMap<string, Length> = this._stack.top.lengths): Map<string, Length>
        {
            const changed = new Map<string, Length>()
            for (const name of names)
                if (this._changedLengths.has(name))
                    changed.set(name, lengths.get(name)!)
            return changed
        }

        // called at the start of a list environment, after its lengths are set (\@listi etc.)
        startList(depth: number): void
        {
            this._stack.top.list = { depth, lengths: this.currentLengths() }
        }

        // the list of the innermost environment, undefined if it is no list; an \item may be in a group in it
        listStart(): ListStart | undefined
        {
            for (const group of this._stack)
                if (group.list || group.kind === "env")
                    return group.list

            return undefined
        }
    }

    return LengthsMixin
}
