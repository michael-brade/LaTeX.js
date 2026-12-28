# API

This section describes the low-level API of the parser and the generator. You will only need it if you implement your
own macros, or if you want to access parts of the result and keep processing them.

The `latex.js` package exports:

- `parse()` and `SyntaxError`: the [parser](#parser)
- `HtmlGenerator`, the [HTML generator](#class-htmlgenerator), and its abstract base class
  [`Generator`](#class-generator)
- `LaTeXJSComponent` and `defineLaTeXJSComponent()`: the [web component](usage.md#webcomponent)
- the TypeScript types `HtmlOptions` (the options of `HtmlGenerator`) and `Hyphenator` (a function that inserts soft
  hyphens into a text)
- `resetSvgIds()`: resets the counter for the ids of the SVG elements that the `picture` environment creates, so that
  translating the same document again gives the same ids (useful in tests)


## Parser

### `parse(latex, options)`

This function parses the given input <latex/> document and returns a generator that creates the output document.

Arguments:

- `latex` <[string]>: the <latex/> source document
- `options` <[Object]>:
  - `generator`: an instance of `HtmlGenerator`
  - `grammarSource` (optional): a name for the source, e.g. its file name; errors report it in `location.source`

Returns the `HtmlGenerator` instance.

### class: SyntaxError

`parse()` throws a `SyntaxError` (a subclass of the built-in `SyntaxError`) if the document cannot be translated: for
actual syntax errors as well as for errors that macros report, like unknown macros or environments, or a missing
argument. Its properties:

- `message` <[string]>: e.g. `unknown macro: \foo`
- `location` <[Object]>: where the error happened: `start` and `end`, each with `line`, `column` (both 1-based) and
  `offset` (0-based), and `source`, the `grammarSource` given to `parse()`
- `expected` and `found`: what the parser expected and what it found instead; `null` if a macro reported the error

`error.format([{ source, text }])` returns a message that shows the line of the error; `source` has to match the
`grammarSource`, `text` is the <latex/> source:

```
Error: unknown macro: \foo
 --> doc.tex:2:25
  |
2 | \begin{itemize}\item a \foo\end{itemize}
  |                         ^^^
```


## class: HtmlGenerator

### CTOR: `new HtmlGenerator(options)`

Create a new HTML generator. `options` is an optional <[Object]> that can have the following properties:

- `documentClass` <[string]>: the document class to use for a document without preamble (default: `"article"`)
- `CustomMacros` <[constructor]>: a class with additional macros, see [Custom Macros](extending.md#custom-macros)
- `hyphenate` <[boolean]|[function]>: `true` (default) hyphenates using the bundled English patterns, `false` disables
  hyphenation. For other languages, pass a function that inserts soft hyphens, e.g. `hyphenateSync` from the
  [hyphen](https://www.npmjs.com/package/hyphen) package: `import { hyphenateSync } from 'hyphen/de'`
- `styles` <[Array]<[string]>>: URLs of additional CSS stylesheets; relative URLs are resolved like the ones of the
  <latex/>.js stylesheets (see [`stylesAndScripts()`](#htmlgenerator-stylesandscripts-baseurl))
- `precision` <[number]>: the number of decimal places of lengths in the output (default: `3`)

### `htmlGenerator.reset()`

Reset the generator. Needs to be called before the generator is used for creating a second document: parsing another
document without a reset fails, e.g. with the error "Two \documentclass commands...".

### `htmlGenerator.htmlDocument(baseURL)`

Returns the full DOM `HTMLDocument` representation of the <latex/> source, including `<head>` and `<body>`. This is meant
to be used as its own standalone webpage or in an `<iframe>`.

`baseURL` will be used as base for the scripts and stylesheets; if omitted, the base will be `window.location.href` or,
if not available, scripts and stylesheets will have relative URLs.

To serialize it, use `'<!DOCTYPE html>' + htmlGenerator.htmlDocument().documentElement.outerHTML`. `outerHTML` doesn't
include the doctype, but without it, browsers render the page in quirks mode, with wrong font sizes: class names ignore
the case then, so `\large`, `\Large`, and `\LARGE` would all have the same size.

### `htmlGenerator.stylesAndScripts(baseURL)`

Returns a `DocumentFragment` with the `<link>` and `<script>` elements the document needs: the KaTeX stylesheet, the
stylesheet of the size option of the document class (`css/size10.css`, `css/size11.css`, or `css/size12.css`, with the
font sizes and the lengths that depend on it), the stylesheets of the document class and the packages, the `styles`
from the options, and `js/base.js`. This usually is part of the `<head>` element.

If `baseURL` is given, the files will be referenced with absolute URLs, otherwise with relative URLs.

### `htmlGenerator.domFragment()`

Returns the DOM `DocumentFragment` of the document: the text body (`<div class="body">`), with the footnotes at its end,
and the margin notes, if there are any. This does not include the scripts and stylesheets and is meant for testing and
low-level embedding.

### `htmlGenerator.applyLengthsAndGeometryToDom(element)`

Sets the page geometry (text width and margins) of the document as CSS variables in the style of `element`, as well as
the font sizes and lengths that differ from the stylesheets. For font sizes other than 10pt, 11pt, or 12pt, (e.g.
`\documentclass[14pt]{article}`) it writes all lengths scaled relative to 10pt. Also it writes the lengths that were set
with `\setlength` in the preamble, like `\parindent`, `\parskip`, `\leftmargini` or `\bigskipamount`. (Lengths that are
set in the document are already part of the elements that use them, see [`useLengths()`](#class-generator).)
`htmlDocument()` does this for its `<html>` element, and the web component for itself. When you use `domFragment()`,
call it for an element that contains the fragment, e.g. `document.documentElement`.

### `htmlGenerator.documentTitle`

The title of the document as plain text, as set by `\maketitle`, or `"untitled"` if there was no `\maketitle`.
`htmlDocument()` uses it as `<title>`.


## class: Generator

`Generator` is the abstract base class of `HtmlGenerator`. It holds the state of the document (groups, fonts, counters,
lengths, labels, ...), and it is the API that macros use to create output and to change that state: a class with macros
gets the generator in its constructor, see [Custom Macros](extending.md#custom-macros). These are its most important
methods:

**Creating output**

- `create(kind, children, classes, lengths)`: an element of the given kind, with the given children (a node or an array
  of nodes) and CSS classes (a string). The kinds are `"inline"` and `"block"` (in HTML: `<span>` and `<div>`), `"par"`,
  `"linebreak"`, the sectioning kinds, kinds for lists, etc.; see `Elements` in `src/generator/elements.ts`. A `<p>` or
  `<span>` that contains block-level elements becomes a [custom element](limitations.md#due-to-html-and-css). Paragraphs
  and lists use the lengths that were changed in the document, like `\parindent`; the optional `lengths` (from
  `currentLengths()`) are the ones at the start of the element if it is created later, e.g. at the end of a paragraph.
- `createText(text)`: a text node with the current font attributes and color, hyphenated
- `addAttributes(nodes)`: the node or array of nodes with the current font attributes and color, e.g. an argument
  that is not the result of the macro, like the label of an item; the result of a macro gets them from `macro()`
- `createVerbatim(text)`: verbatim text like `\verb`: an element in typewriter font, without hyphenation, and of the
  current font attributes only with the size; it has the current color
- `createFragment(...nodes)`: a fragment of the given nodes or arrays of nodes
- `createLink(url, children)`, `createImage(width, height, url)`
- `createColorBox(content, background, frame)`: a box around the content with the background color, like `\colorbox`;
  with `frame` (`{ color }`), also with a frame like the one of `\fbox` in that color, like `\fcolorbox`. Without a
  color, the box has no background, and the frame has the color of the text
- `macro(name, args)`: the output of another macro, e.g. `this.g.macro("LaTeX")`
- `beginList(item, list)`: called by the macro of a vertical-mode environment, makes the environment a list: `item`
  makes its items, `list` the list from them, see [Environments](extending.md#environments)

**Groups, fonts and colors**

- `enterGroup(copyAttrs)`, `exitGroup()`: like `{` and `}`; changes of the font and the color last until the end of
  the current group. By default, text created in the group only gets the attributes (font and color) set in the group
  itself: a macro's result gets the current attributes from `macro()` anyway, so they aren't repeated inside it. With
  `copyAttrs = true`, the text also gets the attributes of the enclosing groups, as in `{...}` in the text and in
  environments, whose output nobody adds them to. Groups have to be nested properly: a group that a macro enters has
  to be exited by the same macro, or, if it is the macro of an environment, by the macro at the end of the
  environment.
- `setFontFamily(family)`: `"rm"`, `"sf"` or `"tt"`
- `setFontWeight(weight)`: `"md"` or `"bf"`
- `setFontShape(shape)`: `"up"`, `"it"`, `"sl"` or `"sc"`; `"em"` toggles between italic and upright
- `setFontSize(size)`: `"tiny"`, `"scriptsize"`, `"footnotesize"`, `"small"`, `"normalsize"`, `"large"`, `"Large"`,
  `"LARGE"`, `"huge"` or `"Huge"`
- `setColor(color)`: the color of the text, like `\color`; a color is an array `[red, green, blue]`, each from 0 to 1
- `fontFamily()`, `fontWeight()`, `fontShape()`, `fontSize()`, `textDecoration()`, `color()`: the value that was set
  in the current group, or that the group copied from its parent; `undefined` if the one of the surrounding text still
  applies
- `setAlignment(alignment)`: `"centering"`, `"raggedright"` or `"raggedleft"`
- `setLocal(key, value)`, `local(key)`: a value that is local to the current group, for the state of a package or of
  custom macros: like a definition in <latex/>, it lasts until the end of the group, and the groups inside it see it
  too, whether they copy the attributes or not. The key is a string, which should begin with the name of the package to
  avoid clashes, or a symbol. `local(key)` is `undefined` if no group has set the key
- `setGlobal(key, value)`: sets the value for all groups, like `\global` in <latex/>: it replaces the values that the
  current group and the groups around it have set, and it lasts after them

**Counters and lengths**

- `newCounter(name, parent)`: creates a counter that is reset whenever the optional counter `parent` is stepped;
  like `\newcounter`, it defines `\the<name>`, which shows the value in arabic numerals; a documentclass or package
  loaded afterwards, the custom macros and the document can redefine it. It is an error if the counter already exists
- `counter(name)`, `setCounter(name, value)`, `stepCounter(name)`
- `arabic(n)`, `roman(n)`, `Roman(n)`, `alph(n)`, `Alph(n)`: a number formatted like `\arabic` etc.
- `newLength(name)`, `length(name)`, `setLength(name, length)`: lengths are `Length` objects, like the parsed arguments of
  type `l`; like in <latex/>, a length that is set in a group only lasts until the end of the group. A `Length` has the
  value for CSS in `value` (e.g. `"19.925px"` or `"1.5em"`), and the text that `\the` shows in `print` (e.g. `"15.0pt"`)
- `useLengths(node, names)`: the node uses the current values of the given lengths, like `\fbox` uses `\fboxsep` and
  `\fboxrule`. Their defaults are in the stylesheets, so only the lengths that were set in the document are added to the
  node (in HTML as CSS variables).
- `currentLengths()`: the current lengths, which later calls of `setLength()` don't change

**References**

- `refCounter(counter, id)`: makes the counter the one that the next `\label` refers to; without `id`, it returns a new
  anchor element to put into the output
- `setLabel(name)`, `ref(name)`: like `\label` and `\ref`

**Errors**

- `error(message)`: reports an error; while parsing, it is thrown as a [`SyntaxError`](#class-syntaxerror) with the
  current position in the source

[boolean]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Data_structures#Boolean_type "Boolean"
[string]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Data_structures#String_type "String"
[number]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Data_structures#Number_type "Number"
[constructor]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Classes/constructor "Class"
[function]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Function "Function"
[Object]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object "Object"
[Array]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array "Array"
[Map]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map "Map"
