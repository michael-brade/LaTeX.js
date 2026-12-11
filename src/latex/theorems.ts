import type { HtmlGenerator } from "../generator/html/generator.ts"

import { Elements } from "../generator/generator.ts"
import type { MacroFn } from "../macros.ts"


/**
 * The fonts of a theorem style: functions that set them in the current group. The head is the name, the
 * number and the punctuation; the note is the optional argument of the environment, in the head.
 */
export interface TheoremStyle
{
    headfont: (g: HtmlGenerator) => void
    // undefined: the note is in the font of the head
    notefont?: (g: HtmlGenerator) => void
    // undefined: the number is in the font of the head
    numberfont?: (g: HtmlGenerator) => void
    headpunct: string
    bodyfont: (g: HtmlGenerator) => void
}


const bold = (g: HtmlGenerator) => g.setFontWeight("bf")
const medium = (g: HtmlGenerator) => g.setFontWeight("md")
const italic = (g: HtmlGenerator) => g.setFontShape("it")
const upright = (g: HtmlGenerator) => g.setFontShape("up")

// \normalfont, but only the attributes that differ from the active ones are set, so that the body of a theorem in
// normal text gets no attributes
export const normalfont = (g: HtmlGenerator) => {
    if ((g._activeAttributeValue("fontFamily") ?? "rm") !== "rm") g.setFontFamily("rm")
    if ((g._activeAttributeValue("fontWeight") ?? "md") !== "md") g.setFontWeight("md")
    if ((g._activeAttributeValue("fontShape") ?? "up") !== "up") g.setFontShape("up")
}

// the styles of theorems: the one of the kernel's \newtheorem, and the three styles of amsthm, where the note is
// not bold, and the number is upright
export const theoremStyles: Record<string, TheoremStyle> = {
    // \bfseries #1\ #2\ (#3), and \itshape
    kernel:     { headfont: bold, headpunct: "", bodyfont: italic },

    plain:      { headfont: bold, notefont: medium, headpunct: ".", bodyfont: italic },
    definition: { headfont: bold, notefont: medium, headpunct: ".", bodyfont: normalfont },
    remark:     { headfont: italic, notefont: upright, numberfont: upright, headpunct: ".", bodyfont: normalfont },
}


// the nodes with the attributes that `font` sets; they must have been created without any
function withFont(g: HtmlGenerator, font: ((g: HtmlGenerator) => void) | undefined, nodes: Node[]): Node[]
{
    if (!font)
        return nodes

    g.enterGroup()
    font(g)
    const result = g.addAttributes(nodes)
    g.exitGroup()

    return result
}


/**
 * The head of a theorem: "Name number (note)" and the punctuation, in the fonts of the style.
 *
 * @param name the name of the theorem (it is copied)
 * @param number the number, or undefined if the theorem is not numbered
 * @param note the optional argument of the environment
 */
export function theoremHead(g: HtmlGenerator, style: TheoremStyle, name: Node, number?: Node[], note?: Node): Node[]
{
    // a group without attributes: the nodes of the head get the ones of their font all at once
    g.enterGroup()

    const nodes: Node[] = [ name.cloneNode(true) ]

    if (number)
        nodes.push(g.createText(" "), ...withFont(g, style.numberfont, number))

    if (note)
        nodes.push(g.createText(" "), ...withFont(g, style.notefont, [ g.createText("("), note, g.createText(")") ]))

    if (style.headpunct)
        nodes.push(g.createText(style.headpunct))

    const head = withFont(g, style.headfont, nodes)
    g.exitGroup()

    return head
}


/**
 * Begin a theorem-like environment: \trivlist\item[head] in LaTeX. To be called by the macro of a vertical mode
 * environment. The head starts the first paragraph of the content, the environment is a block of the given
 * classes, and `end` may change the content (it is called when the environment ends).
 *
 * @param id the id of the block, the target of a \ref to it
 */
export function beginTrivlistItem(g: HtmlGenerator, classes: string, head: Node[], id?: string,
                                  end?: (content: Node[]) => void): void
{
    // the space between the head and the text (\labelsep in LaTeX)
    const label = [ ...head, g.createText(" ") ]

    g.beginList(
        () => content => {
            const nodes = content as Node[]
            const first = nodes[0]

            if (first instanceof window.HTMLElement && /^p(-latex)?$/i.test(first.nodeName))
                first.prepend(...label)
            else
                nodes.unshift(g.create(Elements.block, label))

            end?.(nodes)
            return nodes
        },
        items => {
            const el = g.create(Elements.block, items as Node[], classes)
            if (id)
                g.setId(el, id)
            return [ el ]
        }
    )

    // the only item, its label is the head
    g.item(null)
}


/**
 * \newtheorem{env}[numbered like]{name} and \newtheorem{env}{name}[within]: define the environment env, with an
 * optional argument, the note. Like in LaTeX, the definition is global.
 *
 * @param counter the counter of another theorem to share; or null to define a theorem without a number
 *                (\newtheorem* of amsthm)
 */
export function newTheorem(g: HtmlGenerator, style: TheoremStyle, env: string, counter: string | null | undefined,
                           name: Node, within?: string): void
{
    if (g.hasMacro(env) || g.hasMacro("end" + env))
        g.error(`environment ${env} already defined`)

    if (counter === undefined) {
        counter = env
        g.newCounter(counter, within)

        // \the<env> is \the<within>.\arabic{<env>}
        if (within)
            g.macroManager.defineDefault("the" + counter, () => [ ...g.macro("the" + within), ".", g.arabic(g.counter(env)) ])
    } else if (counter !== null && !g.hasCounter(counter)) {
        g.error(`no such counter: ${counter}`)
    }

    const ctr = counter

    const begin: MacroFn = (note?: Node) => {
        let id: string | undefined
        let number: Node[] | undefined

        if (ctr) {
            id = env + "-" + g.nextId()
            g.stepCounter(ctr)
            g.refCounter(ctr, id)
            number = g.macro("the" + ctr)
        }

        beginTrivlistItem(g, "theorem", theoremHead(g, style, name, number, note), id)
        style.bodyfont(g)
        return []
    }

    // the next paragraph continues the text before the environment if there is no blank line in between
    const end: MacroFn = () => { g.continue(); return [] }

    g.macroManager.define(env, begin, { mode: "V", args: [ "o?" ] })
    g.macroManager.define("end" + env, end)
}
