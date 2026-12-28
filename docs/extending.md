---
title: Extending LaTeX.js
---

# Extending <latex/>.js

<latex/>.js can be extended with custom macros, and with document classes and packages written in JavaScript. To work
on <latex/>.js itself, see [Development](development.md) and then [Architecture](architecture.md).

## Overview

The generated PEG parser parses the <latex/> code. While doing so, it calls appropriate generator functions.
The generator then uses the Macros classes (under `src/latex/`) to execute the macros that the parser encounters.

Both, the parser and the macros create the resulting HTML DOM tree by calling the
[`HtmlGenerator`](api.md#class-htmlgenerator) functions.

The generator also holds the stack, the lengths, counters, fonts, references, etc. It provides some of
TeX's primitives and basic functionality, the API, so to speak, that the implementation of the macros uses, see
[`Generator`](api.md#class-generator).

The macros are methods of classes: `src/latex/latex.ltx.ts` (like `latex.ltx` in <latex/>), the document classes, and
the packages. They are loaded in that order, and a later definition of a macro replaces an earlier one. Custom macros
override all of them; only macros that are redefined while the document is translated (e.g. `\thesection` by
`\appendix`) take precedence over custom macros.

## Custom Macros

To define your own <latex/> macros in JavaScript and extend <latex/>.js, you have to create a class that contains these
macros and pass it to the `HtmlGenerator` constructor in the `options` object as `CustomMacros` property. For instance:

```js
class CustomMacros
{
    static args = {}

    constructor(generator) {
        this.g = generator
    }

    static { this.args.bf = ["HV"] }
    bf() {
        this.g.setFontWeight("bf")
    }

    static { this.args.hello = ["H", "g"] }
    hello(name) {
        return ["Hello, ", name, "!"]
    }
}

const generator = new HtmlGenerator({ CustomMacros })
```
or, if the macro arguments should be declared all in one place:
```js
class CustomMacros
{
    static args = {
        bf:     ["HV"],
        hello:  ["H", "g"]
    }
    ...
}
```

to define the <latex/>2.09 macro `\bf`, and a macro `\hello{name}`.

Every method of the class is a macro, except the constructor and methods whose name starts with `_` (helpers). The
constructor gets the generator, which macros use to create output and to change the state of the document, see
[Generator](api.md#class-generator). Custom macros override the macros of <latex/>.js, the documentclass, and all
packages.

A class may also declare `static symbols`, a <[Map]<[string], [string]>> from macro name to a string, each of which
becomes a macro without arguments that produces that string.

A macro returns an array of nodes and strings; a string becomes text with the current font attributes. A macro that
doesn't create output, like most macros of type `HV` (see below), returns nothing. Like in <latex/>, the spaces on both
sides of such a macro remain, e.g. in `a \setcounter{c}{1} b`; declare the argument type `is` or `sh` (see below) to
skip the spaces after it.

If you are going to define custom macros in an external file and you want to use that with the CLI, you will have to
name the file just like the class, or you will have to default export it. The web component loads its `macros` as an
ES module, so there, the class has to be the default export:

```js
// MyMacros.js
export default class MyMacros
{
    // ...
}
```

### Macro Arguments

`static args` above is an <[Object]> that maps the macro name to the type and arguments of the macro. If a macro doesn't
take arguments and is a horizontal-mode macro, `args` can be left undefined for it. (The macros of <latex/>.js itself
declare the same with the decorators `@Macro` and `@Args`, see `src/macros.ts`.)

The first array entry of `args[<macro name>]` declares the macro type:

| type | meaning |
| ---- | ------- |
| `H`  | horizontal-mode macro - its output starts a paragraph (if there is none yet); one without output that has to start a paragraph, like `\noindent`, calls `this.g.leaveVmode()` |
| `V`  | vertical-mode macro - ends the current paragraph |
| `HV` | horizontal-vertical-mode macro - neither starts nor ends a paragraph; if it creates output, `this.g.inVmode()` tells whether that is between paragraphs or part of one |
| `P`  | only in preamble |

The rest of the list (array entries) declares the arguments:

|  arg  | delims | meaning                        | content | output |
| ----- | ---- |--------------------------------------|---------|--------|
| `s`   |      | optional star                        |||
|||||
|  `g`  | \{ } | <latex/> code group (possibly long)  | TeX allows `\endgraf`, but not `\par`... so allow `\par` as well; or a single token without braces (see below) | |
| `hg`  | \{ } | restricted horizontal mode material  | or a single token without braces (see below) ||
|`hg-is`| \{ } | restricted horizontal mode material without the spaces at its start (only in `\frame` right now) |||
| `o?`  |  [ ] | optional arg                         | <latex/> code | `undefined` if it is not given, `[]` if it is empty |
|||||
|  `h`  |      | restricted horizontal mode material  ||  |
|||||
|  `i`  | \{ } | id                                   | letters only |  |
| `ie`  | \{ } | id or empty                          | letters only, or nothing |  |
| `i?`  |  [ ] | optional id                          | letters only |  |
|  `k`  | \{ } | key                                  | anything but = and , | |
| `k?`  |  [ ] | optional key                         | anything but = and , | |
|`csv`  | \{ } | comma-separated values               || |
|`csv?` |  [ ] | optional comma-separated values      ||  |
|`kv`   | \{ } | key-value list                       | `key=value` or `key`, comma-separated; a value in braces may contain `=` and `,` | a `Map`; a key without a value maps to `true` |
|`kv?`  |  [ ] | optional key-value list              | like `kv` | like `kv`, or `undefined` if it is not given |
|  `u`  | \{ } | url                                  | a URL as specified by RFC3986 |  |
|  `c`  | \{ } | color expression                     | a name, `.` for the current color, or an expression like `-red!30!blue!50` | `{ source, name, mix, complement }`: the expression as written, the name, the colors it is mixed with in turn (`{ pct, name }`), and whether it is the complement; of an extended expression, a color series or a function only `source` (see `ColorExpression` in `src/latex/packages/xcolor.ts`) |
|`c-ml` | \{ } | color model list                     | models separated by `/`, e.g. `rgb/cmyk` | `{ core, models }` |
|`c-ml?`| [ ]  | optional color model list            | like `c-ml` | like `c-ml` |
|`c-ssp`| \{ } | color set specification              | `name,spec list;name,spec list;...` | an array of `{ name, speclist }` |
|`c-spl`| \{ } | color specification list             | a specification for each model, separated by `/` | an array: for each model, an array of numbers, or a string (a value of the `HTML` model, or a name) |
| `cs`  | \{ } | macro name                           | `\macro`, with or without braces | |
|`cs-peek`|    | the next macro, without consuming it | the macro that comes next, after spaces and comments, like with TeX's `\futurelet` | its name, or `undefined` if anything else comes next |
| `reg` |      | register                             | a counter as `\value{counter}`, or a length `\name`: `{ counter: "name" }` or `{ length: "name" }` | |
|  `r`  | \{ } | raw argument                         | the source without comments and without parsing it as <latex/> (nested groups have to be balanced), or a single token without braces: `\macro` or a character | |
| `rb`  | \{ } | raw body                             | like `r`, as `[source, mode, macros]`: `mode` is `V` if the source contains a paragraph break (`\par` or an empty line) outside of groups, and `H` otherwise; `macros` are the names of the macros that are used outside of groups before such a break, and of the environments that are begun or ended there (whether one of them is a vertical-mode macro is only known when the body is used, since macros can be redefined) | |
| `r?`  | [ ]  | optional raw argument                | the source without comments and without parsing it as <latex/> (a `]` only inside a group) | |
|  `l`  | \{ } | length                               ||  |
|`lg?`  | \{ } | optional length group                ||  |
| `l?`  | [ ]  | optional length                      |||
| `cl`  | \{ } | coordinate/length                    | `<float>` or TeX length |  |
|`cl?`  | [ ]  | optional coordinate/length           ||  |
|  `n`  | \{ } | num expression                       | or a single digit without braces |  |
| `n?`  | [ ]  | optional num expression              ||  |
|  `f`  | \{ } | float expression                     ||  |
|  `v`  | ( )  | vector, a pair of coordinates        | (float/length, float/length) |
| `v?`  |      | optional vector                      |||
|||||
| `is`  |     | ignore (following) spaces             |||
| `sh`  |     | space hack: if a space comes right before the macro, ignore the spaces after it so that only one remains |||
|  `X`  |     | execute the macro now with the arguments parsed so far |||

Like in TeX, a mandatory argument can be a single token without braces: `\setlength\parindent{0pt}`, `\textbf x`, or
`\setcounter{secnumdepth}0`. For `g`, `hg` and `hg-is`, that token is a character or a macro, e.g. `\mbox\quad`; if that
macro takes arguments, it takes them from the source that follows it, which TeX does not do. An argument without braces
cannot choose one of the alternative argument lists (see below).

So, in the following example, the macro `\title` would be a horizontal-vertical-mode macro that takes one mandatory
TeX-group argument:

```js
args['title'] = ['HV', 'g'];
```

`X` is a special entry and may be used several times: the macro is executed already at that point, with the arguments
that have been parsed so far. This is needed when something has to be done before the next arguments are parsed. The
macro is executed again with all arguments once they are parsed; the return value of the early executions is ignored.
For instance, `\textbf` is declared as `['H', 'X', 'g']`: the first execution opens a group and sets the font, so that
the argument is parsed with it; the second one closes the group again.

Instead of an argument type, an entry can also be an array of alternative argument lists. The parser chooses the list
whose first argument matches the next character in the source: `[` for an optional argument, `{` for a mandatory one.
For instance, `xcolor` declares `\color` as `['HV', [['c-ml?', 'c-spl'], ['c']], 'is']`.

### Environments

An environment `\begin{name}`...`\end{name}` is defined by a macro `name`, which is executed at `\begin{name}` with
the arguments of the environment, and, if there is one, by a macro `endname`, which is executed at `\end{name}`. In
between, the environment is a group, so font changes in it end with it.

The type of the macro `name` decides what the environment is:

- An `H` or `HV` macro makes a horizontal-mode environment, which is part of the current paragraph: so is what the two
  macros return, and so is the content of the environment. Any declaration can be used like this, e.g.
  `\begin{small}`.
- A `V` macro makes a vertical-mode environment. It ends the current paragraph, and its content is a sequence of
  paragraphs. If the last node that the macro `name` returns is an element, the content becomes its children;
  otherwise, the content follows what the macro returns. What the macro `endname` returns follows the environment.

```js
class CustomMacros
{
    static args = {
        boxed: ["V"]
    }

    constructor(generator) {
        this.g = generator
    }

    boxed() {
        return [this.g.create("block", null, "boxed")]
    }
}
```

translates `\begin{boxed}Some text.\end{boxed}` to `<div class="boxed"><p>Some text.</p></div>`.

`\begin{name}` and `\end{name}` are executed independently of each other: the generator keeps track of the
environments that are not ended yet. So the macros of an environment can begin and end another one, like
`\begin{quote}` and `\end{quote}` in `\newenvironment{note}{\begin{quote}\itshape}{\end{quote}}`. Like in <latex/>,
environments and groups still have to be nested properly.

A list is a vertical-mode environment whose macro calls `this.g.beginList(item, list)`:

- `item(label)` is called at each `\item`, with the label of the item: `undefined` if no label was given (`\item`),
  `[]` if it is empty (`\item[]`). Like an argument of a macro, a given label doesn't have the font and the color of
  the text at `\item` yet: `this.g.addAttributes(label)` adds them. `item` returns a function, which is called with the
  content of the item (an array of nodes) when the item ends, and returns the node(s) of the item.
- `list(items)` is called with the nodes of all the items when the environment ends, and returns an array with the
  node(s) of the list. Vertical space before the first `\item` comes before the list; any other output there is an
  error, like in <latex/>.

For instance, a list that has a check box as its default label:

```js
    static { this.args.checklist = ["V"] }
    checklist() {
        this.g.beginList(
            label => {
                const box = label ? this.g.addAttributes(label) : this.g.createText("☐")
                const itemlabel = this.g.create("itemlabel", this.g.create("inline", box, "hbox llap"))

                return content => this.g.create("listitem", [itemlabel, ...content])
            },
            items => [this.g.create("unorderedList", items)]
        )
    }
```

## Document Classes and Packages

Document classes and packages are classes of macros as well, see `src/latex/documentclasses/` and
`src/latex/packages/`. Their constructor gets the generator, and the options of `\documentclass` or `\usepackage` as
second argument: a <[Map]> from the option name to its value, or `true` for an option without value. A package also
gets the options of the document class.

What the members of the class store is global. State that has to be local to a group, like a definition in <latex/>,
belongs in the groups of the generator: `this.g.setLocal(key, value)` sets a value until the end of the current group,
`this.g.setGlobal(key, value)` for all groups, like `\global`, and `this.g.local(key)` returns the one of the innermost
group that set it, see [`Generator`](api.md#class-generator). For instance, `xcolor` keeps the colors that the document
defines there, and the color of the text in the model it was given in.

A document class or package can declare the stylesheet the document needs with `static css`, a URL relative to the
directory with the assets, e.g. `static css = "css/article.css"`. This only works for document classes and packages;
for custom macros, use the `styles` option of `HtmlGenerator`.

When <latex/>.js runs in Node, `\documentclass{name}` and `\usepackage{name}` also look for document classes and
packages that are not built in: they are loaded with `require()` from `dist/documentclasses/name.js` and
`dist/packages/name.js` in the `latex.js` package. Such a module has to export the class, either as default export or
as named export.

A table, like `tabular`, is a horizontal-mode environment whose macro calls `generator.beginTable(columns, options)`
with the column specification (a `cols` argument); like in <latex/>, the table starts a paragraph if there is none yet.
From then on, the generator collects the content in cells: `&` ends a cell, `\\` a row. The macro `\endenv` calls
`generator.endTable()`, which returns the table with its columns, rows, cells, and rules, and creates the output from it
with `generator.createTable(table)`:

```js
static args = {
    tabular: ['H', 'i?', 'cols']
}

tabular(pos, columns) {
    this.g.beginTable(columns, { pos });
}

endtabular() {
    return [ this.g.createTable(this.g.endTable()) ];
}
```

[boolean]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Data_structures#Boolean_type "Boolean"
[string]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Data_structures#String_type "String"
[number]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Data_structures#Number_type "Number"
[constructor]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Classes/constructor "Class"
[function]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Function "Function"
[Object]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object "Object"
[Array]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array "Array"
[Map]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map "Map"
