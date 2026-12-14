# Limitations

- Deprecated macros, or macros that are not supposed to be used in <latex/>, won't even exist in <latex/>.js.
  Examples include: `eqnarray`, the old <latex/> 2.09 font macros `\it`, `\sl`, etc.
  See also [`l2tabuen.pdf`](https://mirrors.ctan.org/info/l2tabu/english/l2tabuen.pdf).
- The defaults of the fonts, like `\familydefault`, `\rmdefault`, `\sfdefault`, or `\bfdefault`, are only names:
  redefining them, e.g. with `\renewcommand{\familydefault}{\sfdefault}`, does not change the fonts.
- Because of the limitations when parsing <TeX/> as a context-free grammar (see [below](#parsing-tex)), native <latex/>
  packages cannot be parsed and loaded. Instead, the macros those packages (and documentclasses) provide have to be
  implemented in JavaScript.
- Every macro in <latex/>.js has to return a document (fragment) node, so incomplete snippets of <latex/> are currently
  unsupported; for the macros and environments defined in the document, see [below](#parsing-tex).
- The parser parses the items of a list as its content, so an `\item` has to be in the list itself, not in a group or
  another environment in it: `\begin{itemize}{\small \item a}\end{itemize}` is an error (`lonely \item`). A macro
  that expands to `\item` works.
- This is a <latex/> implementation, so most of the plain<TeX/> macros are missing. Also, I don't create an intermediate
  AST, so <TeX/>'s conditional expressions would be really hard to implement.
- `\the` shows a length in pt like <TeX/>, e.g. `15.0pt`, but a length in `em` or `ex` in that unit, e.g. `1.5em`:
  <latex/>.js keeps such a length relative to the font of the element that uses it, whereas <TeX/> converts it to pt when
  it is set. A length that was given in another unit than pt may differ from <TeX/> in the last decimal, e.g. `1in` is
  `72.27pt` instead of `72.26999pt`, and lengths have no stretch and shrink (see [below](#due-to-html-and-css)).
- Macros that have no effect on the HTML are accepted and ignored, e.g. `\NeedsTeXFormat`, `\DocumentMetadata`,
  `\makeindex`, `\pagenumbering`, and `\pagestyle`. `\PassOptionsToPackage` and `\PassOptionsToClass` are ignored as
  well: a package only gets the options of its `\usepackage` and those of the documentclass.


## ... due to HTML and CSS

There are some limitations that could theoretically be fixed with (a lot) more effort:

- <TeX/> boxes have a height and a depth, the depth being 0 if the box doesn't contain text that needs it. CSS boxes
  don't know about depth, they only have a height. HTML text in a box does have a baseline, but it *always* adds the
  space under the baseline. This causes little visual differences compared to <latex/>.
- Paragraphs are `<p>` elements, and boxes are `<span>` elements. HTML doesn't allow block-level elements in either: a
  browser that parses HTML even ends the `<p>` where one begins. So a paragraph or box that contains one, e.g. a
  `tabular` or a list in a `\parbox`, is a `<p-latex>` or `<span-latex>` element instead, which looks the same.
  Your own CSS rules for `p` or `span` have to include them.
- Horizontal glue, like `\hfill` in a paragraph of text, or stretch and shrink in lengths, is not possible, unless
  I switch to use something like `tex-linebreak2`.
- A `tabular` is a `<table>` whose cells are aligned at their baseline; its vertical rules are borders of the cells,
  and its horizontal rules are rows of their own. There are some differences, though:
  - A cell of `\multicolumn` that has @-expressions or two vertical rules next to each other of its own has them in a
    line with its text, so its rules are only as high as its text, not as its row.
  - A cell of `\multicolumn` that is wider than the columns it spans makes them wider: <latex/> adds the extra width
    to the last of them, a browser distributes it over all of them.
  - Firefox (as of version 159) makes a row only as high as its highest cell, not as high as its cells need once they
    are aligned at their baseline. So if a cell has more lines than another one with a higher first line, like a
    fraction or text in a larger font, its last line overflows the row. That is a bug in Firefox.
  - The `array` package is not available: no `m` and `b` columns, and no `>{...}`, `<{...}`, or `!{...}`.
  - The width of a `p` column and of a `tabular*` has to be given with a unit: lengths like `\textwidth` cannot be used
    there yet (nor anywhere else).


The following features in <latex/> just cannot be translated to HTML, not even when using JavaScript:

- <TeX/> removes any whitespace from the beginning and end of a line when breaking a line right before or after it, even
  consecutive ones that would be printed in the middle of a line, like `\ ` or `~` or ^^0020. This is not possible in
  HTML (yet - maybe it will be with CSS4).
- vertical glue makes no sense in HTML, and is impossible to emulate, except in boxes with fixed height
- `\vspace{}` with a negative value in horizontal mode, i.e. in the middle of a paragraph of text, is not possible
  (but this feature is useless anyway)

And the concept of pages does not really apply to HTML, so any macro related to pagebreaks will be ignored. One
could say that splitting a HTML file into multiple files is like a pagebreak, but then, still, it would be much
easier to handle: just choose a break before a new section or paragraph. There is no absolute space limitation
like on a real page.

For the same reason, the footnotes are not at the bottom of a page, but all at the end of the document, after the
text. The mark of a footnote in the text links to the footnote, and the mark in front of the footnote links back.



## <a name="parsing-tex"></a> ... when parsing TeX as a context-free grammar

This is a PEG parser, which means it interprets <latex/> as a context-free language. However, <TeX/> (and therefore <latex/>) is
Turing complete, so <TeX/> can only really be parsed by a complete Turing machine. It is not possible to parse the full
<TeX/> language with a static parser. See
[here](https://tex.stackexchange.com/questions/4201/is-there-a-bnf-grammar-of-the-tex-language) for some interesting
examples.

It is even undecidable whether a <TeX/> program has a parse tree. There has been done some research
on the problem of parsing <TeX/>, see [here](http://www.mathematik.uni-marburg.de/~seba/publications/sle10.pdf).

To quote the four problems of <TeX/>:

- Since <TeX/> has dynamic scoping, it is not possible to determine statically
  wheather `a` is an argument to `\app` in `\app a` or just another letter. It depends on the definition of `\app` at
  runtime.

- Macros can be passed as arguments to other macros, further complicating this problem. E.g.:
  ```tex
  \def\app #1 #2 {#1 #2}
  \def\id #1 {#1}
  \app a b
  \app \id c
  ```
  Thus, targets of macro calls can in general not be determined statically.

- <TeX/> has a lexical macro system, which means macro bodies do not have to be syntactically correct pieces
  of <TeX/> code. Also, macros can expand to new macro definitions.

- Tex allows custom macro call syntax. Basically, any syntax could be changed.


I therefore take a slightly different approach:

- First, I don't care about <TeX/>, but only <latex/>, and most <latex/> documents do not use <TeX/> syntax, or `\def` in
  particular. Therefore, this parser assumes standard <latex/> syntax and catcodes.

- Second, macros and environments can be defined in the document with `\newcommand`, `\renewcommand`,
  `\providecommand`, `\newenvironment`, and `\renewenvironment`, but not with `\def`. Anything more complicated has to
  be implemented in JavaScript.


### Macros and environments defined in the document

A macro that was defined with `\newcommand` is expanded like in <TeX/>: where the parser comes to it, it replaces the
macro and its arguments by the body, with the source of the arguments in the place of the parameters, and goes on
parsing there. The same goes for `\begin` and `\end` of an environment that was defined with `\newenvironment`, which
are replaced by the code at its beginning and at its end. So groups, environments and macro calls don't have to be
complete in a body: `\begin{quote}` or `\begingroup` in one macro can be ended in another one, or in the document,
and `\newcommand\strong{\textbf}` with `\strong{text}` is `\textbf{text}`. Most documents won't notice a difference to
<latex/>, but there are some:

- A `]` that a macro expands to ends the optional argument that the macro is used in. <latex/> reads the optional
  argument before it expands the macros in it, so there, the `]` is part of the argument.

- Macros that the parser handles itself cannot be redefined, for instance `\begin`, `\end`, `\par`, or `\verb`.

- A macro may expand to another one at most 100 times in a row; more is taken for a recursive macro, and is an error.

- Every expansion makes a new copy of the document, so a long document that uses its macros a lot takes long: one of
  300 KB with 8,000 uses of macros defined in it takes seconds.

- The predefined macros are JavaScript, and some of them call each other directly. Redefining a macro with
  `\renewcommand` changes every use of it in the document and by macros that look it up by name (e.g. `\abstractname`,
  `\thesection`, `\labelitemi`), but not by those.


### Expansion and Execution

Additionally, this parser only implements <TeX/>'s distinction of expansion and execution for the macros that are
defined in the document: the predefined macros are JavaScript, and each one is executed at once, with the arguments
that follow it in the source, and returns an HTML fragment.

Skipped spaces and macros that expand to a macro taking a parameter further down in the input provide a good
illustration of why <TeX/> makes this distinction. Consider the commands
```tex
\def\a{\penalty200}
\a 0
```
This is not equivalent to
```tex
\penalty200 0
```
which would place a penalty of 200, and typeset the digit 0. Instead, it expands to
```tex
\penalty2000
```
because the space after `\a` is skipped in the input processor. Later stages of processing then receive the sequence
```tex
\a0
```
A macro defined with `\newcommand` behaves like that: the space after `\a` is skipped, and the expansion is followed by
the `0`. However, <latex/> documents themselves usually don't rely on or need this feature.

This also means that you cannot use `\vs^^+ip` to have <latex/>.js interpret it as `\vskip`. Again, this is a feature
that most people will probably never need.

### Spaces

`\unskip`, `\ignorespaces`, and the space hack of macros like `\label` and `\index` (which leave only one space if
there is a space on both sides of them) are done by the parser, which sees the source and the expansions of the macros
defined in the document, but not what the predefined macros output, so:

- `\unskip` and `\put` only remove a space that comes directly before them (braces and comments may come in
  between), not one that a predefined macro produced.
- The space hack only applies after a space that comes directly before the macro.
