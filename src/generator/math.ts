import { type Constructor } from "../util/mixin.ts"

import type { CurrentLabel, ReferencesAPI } from "./references.ts"
import type { CountersAPI } from "./counters.ts"


/** how to typeset a math environment */
export interface MathEnvironment
{
    /** the KaTeX environment for the content, if its rows are separate equations; it must not number them itself */
    rows?: string

    /** number the equation, or each of them */
    numbered?: boolean

    /** math in the text, not on a line of its own */
    inline?: boolean
}


/**
 * The source of a math environment, as the parser splits it: the source for KaTeX, and what LaTeX.js does itself.
 */
export type MathItem =
    | string
    | { type: "newline", source: string }                   // \\, but not in a group or a nested environment
    | { type: "tag", source: string, tag: string }          // \tag{tag}
    | { type: "label", label: string }
    | { type: "nonumber" }


export function MathEnvironments<TBase extends Constructor<CountersAPI & ReferencesAPI>>(Base: TBase)
{
    /**
     * This mixin is part of the generator and handles the math environments, like equation and align: KaTeX typesets
     * their content, but the numbers and the labels of the equations are those of the document.
     */
    abstract class MathEnvironmentsMixin extends Base
    {
        _mathEnvironments = new Map<string, MathEnvironment>()


        override reset(): void
        {
            super.reset()

            this._mathEnvironments.clear()
        }


        //// output-specific, implemented by the concrete generator

        abstract parseMath(math: string, display: boolean): unknown

        abstract plainText(node: unknown): string


        newMathEnvironment(name: string, env: MathEnvironment): void
        {
            this._mathEnvironments.set(name, env)
        }

        // the document or the custom macros may define an environment with the same name
        isMathEnvironment(name: string): boolean
        {
            return this._mathEnvironments.has(name) && !this.hasMacro(name)
        }


        // \begin{name} items \end{name}
        mathEnvironment(name: string, items: MathItem[]): unknown
        {
            const env = this._mathEnvironments.get(name)!
            const outerLabel = this.currentLabel()
            const anchors: unknown[] = []

            let source = ""
            let labels: string[] = []
            let numbered = env.numbered
            let tag: string | undefined

            const endEquation = () => {
                if (tag === undefined && numbered) {
                    this.stepCounter("equation")
                    const number = this.plainText(this.createFragment(this.macro("theequation")))
                    source += `\\tag{${number.replace(/[#$%&_{}]/g, "\\$&")}}`
                }

                if (labels.length > 0) {
                    if (tag !== undefined) {
                        const id = "equation-" + this.nextId()
                        anchors.push(this.createAnchor(id))
                        this._setCurrentLabel({ id, label: this.parseMath(`\\text{${tag}}`, false) })
                    } else if (numbered)
                        anchors.push(this.refCounter("equation"))

                    for (const label of labels)
                        this.setLabel(label)

                    this._setCurrentLabel(outerLabel)
                }

                labels = []
                numbered = env.numbered
                tag = undefined
            }

            for (const item of items) {
                if (typeof item === "string") {
                    source += item
                    continue
                }

                switch (item.type) {
                    case "newline":
                        if (env.rows)
                            endEquation()
                        source += item.source
                        break
                    case "tag":
                        tag = item.tag
                        source += item.source
                        break
                    case "label":
                        labels.push(item.label)
                        break
                    case "nonumber":
                        numbered = false
                        break
                }
            }

            endEquation()

            if (env.rows)
                source = `\\begin{${env.rows}}${source}\\end{${env.rows}}`

            return this.createFragment([ ...anchors, this.parseMath(source, !env.inline) ])
        }

        _setCurrentLabel(label: CurrentLabel): void
        {
            this._stack.top.currentlabel = label
        }
    }

    return MathEnvironmentsMixin
}

export type MathEnvironmentsAPI = InstanceType<ReturnType<typeof MathEnvironments>>
