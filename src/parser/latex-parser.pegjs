{{
    import { Length, Vector } from '../types.ts';
    import { Elements } from '../generator/generator.ts';
}}

// per-parse init
{
    let g = options.generator;
    let m = g.macroManager;


    //// expansion

    // A macro that is defined in the document (\newcommand etc.) is expanded like in TeX: where the parser comes to it,
    // it replaces it in the input by its expansion, and parses that as if it had been there all along (see the rule
    // expand). The input is a parameter of this function (peg$parse), so it can be changed: replace() does that, and
    // keeps the state of the parser in line with it.

    // the source as it was given: errors are reported at their position there, see inSource()
    const source = input;

    // the expansions so far, in order: the part [start, end) of the input was replaced by `length` characters, the
    // expansion of `name` (e.g. "\\foo"); an error in them is reported at the position `at` of the input before, as
    // one in the expansion of `name` if there is one (see sourcePosition())
    const expansions = [];

    // a recursive macro: the number of expansions in a row since the input after an expansion last got shorter
    const MAX_NESTED = 100;
    let nested = 0;
    let restLength = Infinity;

    // a control word (\name) at the end of a string; an even number of backslashes before it are linebreaks (\\)
    const ENDS_WITH_CONTROL_WORD = /(?:^|[^\\])(?:\\\\)*\\[a-zA-Z]+$/;

    // \name, and the name of an environment after \begin or \end
    const MACRO = /\\([a-zA-Z]+)(?:[ \t]*\{([a-zA-Z]+)\})?/y;

    // the position where expandable() found nothing to expand, while the input and the definitions are the same: it is
    // asked there again and again (e.g. every escape expands first)
    let nothingAt = -1, nothingExpansions = 0, nothingVersion = 0;

    // Is there anything to expand at the position of the parser (see the rule expand)? This is only a quick check
    // for a macro that is defined in the document, \begin or \end of an environment that is, and \end{document}.
    function expandable()
    {
        const pos = peg$currPos;

        if (input.charCodeAt(pos) !== 92)               // "\\"
            return false;

        if (pos === nothingAt && nothingExpansions === expansions.length && nothingVersion === m.version)
            return false;

        MACRO.lastIndex = pos;
        const [, name, env] = MACRO.exec(input) ?? [];

        const found = name === "begin" || name === "end"
            ? env === undefined || env === "document" || m.isExpansion(env)     // (without env, the parser looks closer)
            : name !== undefined && m.isExpansion(name);

        if (!found) {
            nothingAt = pos;
            nothingExpansions = expansions.length;
            nothingVersion = m.version;
        }

        return found;
    }

    // Replace the part [start, end) of the input, which is at the position of the parser or after it, by the expansion
    // `text` of the macro `name`. Errors in the expansion are reported at the position `at`, as errors in the expansion of
    // `name` if `named` (the \begin and \end of an environment are not: only what their code expands to). Returns true.
    function replace(start, end, text, name, at, named = true)
    {
        const rest = input.length - end;

        nested = rest < restLength ? 0 : nested + 1;
        restLength = rest;

        // (at the macro, which is in the expansion before, unless this is code inserted where the parser is)
        if (nested >= MAX_NESTED)
            error(name + ": too many nested expansions (recursive macro?)",
                  start < end ? peg$computeLocation(start, end) : undefined);

        // a control word at the end of the expansion must not take the letters after it into its name
        if (/^[a-z]/i.test(input.charAt(end)) && ENDS_WITH_CONTROL_WORD.test(text))
            text += " ";

        // the start of the expansion is in state M, the input after it goes on in the state it was in after the macro
        const state = texState(end);
        const delta = text.length - (end - start);

        let i = marks.length;
        while (i > 0 && marks[i - 1][0] >= start)
            --i;

        const after = marks.splice(i).filter(([pos]) => pos >= end).map(([pos, s]) => [pos + delta, s])
                                     .filter(([pos]) => pos !== start + text.length);

        if (text.length > 0)
            marks.push([start, "M"]);
        marks.push([start + text.length, state], ...after);

        expansions.push({ start, end, length: text.length, at, name: named ? name : undefined });
        input = input.slice(0, start) + text + input.slice(end);

        // what the parser knows about the input after start is obsolete
        statePos = -1;
        peg$posDetailsCache.length = 1;

        if (peg$maxFailPos > start) {
            peg$maxFailPos = start;
            peg$maxFailExpected = [];
        }

        return true;
    }

    // code inserted at the current position, e.g. of \AtEndDocument once its hook is used, see Generator.addToHook()
    g.setInsertFn((text, name) => replace(peg$currPos, peg$currPos, text, name, peg$currPos));

    // A macro written in JavaScript that uses a macro defined in the document (e.g. \section uses \thesection) gets
    // the output of its expansion: a nested parse of it with the same generator (peg$parse is this very function), see
    // the start rule fragment and Generator.macro().
    g.setParseFn(text => peg$parse(text, { ...options, generator: g, startRule: "fragment" }));


    //// errors

    // The position in the source of a position in the input, and the macros whose expansions it is in, innermost first.
    //
    // A position in an expansion is one at the macro: at the position `at` (after its name), but the macro itself may be
    // in an expansion before, from its beginning (the end of its name may be the end of that expansion).
    function sourcePosition(pos)
    {
        const names = [];
        let after = 0;              // the position is this far after pos: the one of the macro is after its beginning

        for (let i = expansions.length - 1; i >= 0; --i) {
            const { start, end, length, at, name } = expansions[i];

            if (pos >= start + length) {
                pos += end - start - length;
            } else if (pos >= start) {
                after = at - start;
                pos = start;
                if (name !== undefined && !names.includes(name))
                    names.push(name);
            }
        }

        return [pos + after, names];
    }

    // line and column of a position in the source, counted like peggy does
    function sourceLocation(pos)
    {
        let line = 1, column = 1;

        for (let i = 0; i < pos; ++i) {
            if (source.charCodeAt(i) === 10) {
                ++line;
                column = 1;
            } else {
                ++column;
            }
        }

        return { offset: pos, line, column };
    }

    // a SyntaxError at a position in the input is one at the position in the source that it comes from
    function inSource(e)
    {
        if (expansions.length === 0)
            return e;

        const [start, names] = sourcePosition(e.location.start.offset);
        const [end] = sourcePosition(e.location.end.offset);

        e.location = { ...e.location, start: sourceLocation(start), end: sourceLocation(Math.max(start, end)) };

        for (const name of names)
            e.message += ` (in the expansion of ${name})`;

        return e;
    }

    // all errors, those of the grammar and those of the generator, are reported in the source
    const peggyError = error;
    error = (message, location) => {
        try {
            peggyError(message, location);
        } catch (e) {
            throw inSource(e);
        }
    };
    g.setErrorFn(error);

    // the parser failed: the error peggy would throw, but in the source (see the rule syntax_error)
    function syntaxError()
    {
        const pos = peg$maxFailPos;

        throw inSource(peg$buildStructuredError(
            peg$maxFailExpected,
            pos < input.length ? peg$getUnicode(pos) : null,
            peg$computeLocation(pos, pos < input.length ? pos + 1 : pos)
        ));
    }


    //// spaces

    // TeX's input processor (TeXbook, chapter 8) is in one of three states:
    //  - N at the beginning of a line; here EOL produces \par (an empty line), spaces are ignored;
    //    every new line starts in state N
    //  - M in the middle of a line; here a space or EOL produces a space token, and the state becomes S
    //  - S while it skips blanks; here spaces and EOLs are ignored
    // In any state: A control word or control space is followed by state S, any other non-space character
    // (or control symbol) by state M.
    //
    // The state at a position only depends on the line up to it, so it is computed from the input when needed,
    // rather than kept along: that way, it is right no matter how often the parser backtracks.

    // The expansion of a macro for a macro written in JavaScript (start rule fragment) continues a line, so it starts
    // in state M.
    const startState = options.startRule === "fragment" ? "M" : "N";

    // Expansions (see replace()) are in the input, but TeX did not read them as characters: it read them, in state M,
    // when the macro was defined, and after an expansion goes on reading the input in the state it was in after the
    // macro. So the state at these positions is not the one the characters before give: [position, state], sorted.
    const marks = [];

    function markAt(pos)
    {
        let lo = 0, hi = marks.length;

        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (marks[mid][0] < pos)
                lo = mid + 1;
            else
                hi = mid;
        }

        return lo < marks.length && marks[lo][0] === pos ? marks[lo][1] : undefined;
    }

    // the same position is asked for repeatedly by the alternatives of the rules, so remember the last answer
    let statePos = -1;
    let stateAt;

    function texState(pos)
    {
        if (pos === statePos)
            return stateAt;

        let mark = markAt(pos);

        // the next position in a run of blanks, which are asked for one after the other: a blank leaves state N as it
        // is, and leads to state S otherwise (this keeps a long run of blanks from taking quadratic time)
        if (pos === statePos + 1 && mark === undefined && (input[statePos] === " " || input[statePos] === "\t")) {
            statePos = pos;
            stateAt = stateAt === "N" ? "N" : "S";
            return stateAt;
        }

        let i = pos;
        while (mark === undefined && i > 0 && (input[i - 1] === " " || input[i - 1] === "\t"))
            mark = markAt(--i);

        const blanks = i < pos;
        const c = input.charCodeAt(i - 1);                  // \n, \r, and the unicode line and paragraph separators

        statePos = pos;
        stateAt = mark !== undefined                ? (blanks && mark !== "N" ? "S" : mark)
                : i === 0                           ? (blanks && startState === "M" ? "S" : startState)
                : c === 10 || c === 13 ||
                  c === 0x2028 || c === 0x2029      ? "N"
                : blanks || endsWithControlWord(i)  ? "S"   // after a space, a control space, a control word
                :                                     "M";
        return stateAt;
    }

    // does a control word (\name) end at position i? With an even number of backslashes before the letters, these
    // are linebreaks (\\) and the letters are text. Letters right after a mark are no name: the backslash would be
    // before it, in another piece of input.
    function endsWithControlWord(i)
    {
        let j = i;
        while (j > 0 && /[a-z]/i.test(input[j - 1]) && markAt(j) === undefined)
            --j;

        if (j === i || markAt(j) !== undefined)
            return false;

        let k = j;
        while (k > 0 && input[k - 1] === "\\" && markAt(k) === undefined)
            --k;

        return (j - k) % 2 === 1;
    }


    // LaTeX's space hack (\@bsphack/\@esphack): macros like \label skip the spaces after them if a space comes before
    // them to prevent double spaces. This holds the position right after the last space that was output.
    let lastSpace = -1;

    // the position where the actual content (not spaces) of the current group starts
    let groupStart = -1;
}

// Note: this grammar is stateful. Predicates and actions change the state of the generator (groups,
// attributes) and of the macro manager (the arguments being parsed), so
//  - peggy's result cache (option "cache") has to stay off: it would replay results without their side effects,
//  - the check for "possible infinite loops" is disabled (lib/peggy-plugin-no-infinite-loop.ts): some
//    repetitions terminate through state changed in predicates, not through consumed input.


// main rule, entry into the parser
// parses a full LaTeX document, or just the contents of the document environment; returns the generator
latex =
    &with_preamble
    (skip_all_space escape name:identifier &{ return m.beginMacro(name, "HV", "P"); } macro_call)*
    skip_all_space
    (begin_doc / &{ error("expected \\begin{document}") })
        document
    (end_doc / &{ error("\\end{document} missing") })
    .*
    EOF
    { return g; }
    /
    !with_preamble
    // if no preamble was given, start default documentclass
    &{ g.macro("documentclass", [undefined, g.options.documentClass, undefined]); return true; }
    document
    EOF
    { return g; }
    /
    syntax_error


// preamble starts with P macro, then only HV and P macros in preamble
with_preamble =
    skip_all_space escape &is_preamble

begin_doc =
    escape begin _ begin_group "document" end_group

end_doc =
    escape end _ begin_group "document" end_group

// The parser failed. This is the error peggy would throw, but at the position in the source, for the position in the
// input may be in an expansion: the last alternative of the start rules (it is the error at the position that the
// parser came farthest to; they are the same when a start rule just fails).
syntax_error =
    &{ syntaxError(); }


// parses everything between \begin{document} and \end{document}; returns the generator
//
// The code of \AtBeginDocument is inserted at the beginning, the one of \AtEndDocument before \end{document} (see
// expand) or at the end of the source.
document =
    &{ g.enterGroup(false, "document"); return true; }
    skip_all_space            // drop spaces at the beginning of the document
    &{ g.useHook("begindocument"); return true; }
    p:paragraph*
    skip_all_space            // drop spaces at the end of the document
    (!(raw_escape end begin_group "document" end_group) stray_end)?    // an \end that ends no environment: error
    e:(&EOF &{ return g.useHook("enddocument"); } e:paragraph* skip_all_space { return e; })?
    {
        g.exitGroup("document");
        g.createDocument([p, e]);
        g.logUndefinedRefs();
        return g;
    }


// The expansion of a macro that is defined in the document, for a macro written in JavaScript that uses it (e.g.
// \section uses \thesection): this is the start rule of a nested parse of it, see Generator.macro(). It is horizontal
// material, part of whatever the macro makes, and leaves the paragraph as it is.
fragment =
    p:("" { return g.paragraph; }) !{ g.leaveVmode(); }
    c:paragraph_with_linebreak*
    stray_end?
    (EOF / &{ error("illegal use of a macro or of a character"); })
    {
        g.paragraph = p;
        return g.createFragment(c);
    }


// Like in TeX, a paragraph starts at its first horizontal material, i.e. its first output or \noindent. Until then it
// is in vertical mode, where spaces are ignored and lengths can be set that it uses.
paragraph =
    !{ g.enterVmode(); }
    expand
    @(
        break                                   { g.break(); return undefined; }
      / vmode_macro
      / txt:text+
        {
            // text that didn't produce anything (e.g. only declarations, or the end of a group) is no paragraph
            if (txt.some(t => t != undefined))
                return g.create(Elements.par, txt, g.paragraph.classes, g.paragraph.lengths);
        }
    )



// here, an empty line or \par is a linebreak - needed in some macro arguments; but otherwise it is a paragraph break,
// so what follows is in vertical mode until the next paragraph starts: the space of a \vspace comes between the lines,
// and another empty line after a declaration adds no linebreak
paragraph_with_linebreak =
    expand
    @(
        text
      / p:("" { return g.paragraph; })          // vertical material may contain other paragraphs
        v:vmode_macro                           { g.paragraph = p; return v; }
      / break
        {
            if (!g.inVmode()) {
                g.break();
                return g.create(Elements.linebreak);
            }
        }
    )


// a line in restricted horizontal mode: there, \\ does nothing but remove the spaces around it, and \par (or an
// empty line) does nothing at all - the space token before it remains
line =
    linebreak                                   { return undefined; }
    / s:space_token? break                      { return s !== null ? g.createText(g.sp) : undefined; }
    / text


text "text" =
    // a table was begun, and nothing is parsing its cells here yet
    &{ return g.cellsFollow(); } @cells
    / text_item

text_item "text" =
    expand
    @(
        // in vertical mode, spaces are ignored, and the first output starts the paragraph
        // at the beginning of a table cell, spaces are ignored, too
        &{ return g.inVmode() || g.atCellStart(); } @space
        // in a cell of a table, \\ ends the row, it is no linebreak
      / &{ return g.inCell(); } @row_end
      /
        t:(
            characters
          / linebreak
          / hmode_macro
          / math
        )                                       { t != undefined && g.leaveVmode(); return t; }

        // groups
      / begin_group                           & { g.enterGroup(true, "brace"); return true; } // copy attributes
        s:space?                                { groupStart = range().end; return g.createText(s); }
      / end_group                             & { return g.endBraceGroup(); }   // not the } of an argument
        s:space?                                { return g.createText(s); }

        // & ends a cell of a table, and it is an error anywhere else
      / skip_all_space @(alignment_tab          { g.nextCell(); })
    )


characters =
    p:(
        (&"\\" expand)?                         // (expand without a call where it can't: this is tried at every char)
        @(
            ligature
          / primitive
          / skipped                             { return undefined; }   // blanks that TeX skips, and comments
          / &unskip_macro space_token           { return undefined; }   // \unskip removes the space before it
        )
    )+                                          { return g.createText(p.join("")); }


// this rule must always return a string
// (its callers expand first: characters, math_primitive, and arg_token after arg_expand)
primitive "primitive" =
      char
    / space                                 { return g.sp; }
    / hyphen
    / digit
    / punctuation
    / quotes
    / left_br
                        // a right bracket is only text where it cannot end an optional argument
    / @right_br         & { return g.allowsRightBracket() }
    / nbsp
    / ctrl_space
    / diacritic
    / ctrl_sym
    / symbol
    / charsym
    / utf8_char



/**********/
/* macros */
/**********/


// A macro \name is dispatched on its mode: each of the following rules accepts the modes allowed in its
// context. The identifier is parsed once, and m.beginMacro() consults the macro table once: if name is a
// macro of one of the given modes, it starts the parsing of its arguments (see macro_call).


// H macros (include \leavevmode), and, in horizontal mode, HV macros
hmode_macro =
    sb:("" { return lastSpace === offset(); })  // is there a space right before the macro?
    gs:("" { return groupStart === offset(); }) // is the macro at the start of a group?
    escape
    @(
      name:identifier &{ return g.inVmode() ? m.beginMacro(name, "H") : m.beginMacro(name, "HV", "H"); } r:macro_call
      // the space hack: skip the spaces after the macro
      (&{ return sb && m.hasSpaceHack(name); } skip_space)?
      // the space after a macro without output must not collapse if
      //  - there is a space before the macro
      //  - or the macro is at the start of a group
      s:(&{ return r == undefined && (sb || gs); } @space)?
      // a macro without output at the start of a group moves the start of the group behind it
      // (and behind the comments and blanks that TeX skips after it)
      (&{ return r == undefined && gs && !s; } skipped* { groupStart = range().end; })?
      { return s ? g.createFragment(r, g.createText(s)) : r; }
    / &is_hmode_env @h_environment
    / verb

    / &is_preamble only_preamble            // preamble macros are not allowed
    / !begin !end unknown_macro
    )


// V macros (include \par), and, in vertical mode, HV macros
vmode_macro =
    skip_space              // but not an empty line, see the break rule
    escape
    !par                    // a paragraph break, see the break rule
    !(&{ return g.inList(); } "item" !char)     // an \item of the list begins its next item, see list_items
    @(
        name:identifier &{ return m.beginMacro(name, "HV", "V"); } !{ g.enterVmode(); } @macro_call
      / &is_vmode_env @v_environment
    )



is_preamble =
    id:identifier &{ return m.isPreamble(id); }

is_vmode =
    id:identifier &{ return m.isVmode(id); }


// \begin or \end of an environment of that mode; an \end that does not end an environment here is just the
// end of what is being parsed (see g.endsEnvironment()). The \end of a vertical mode environment ends the paragraphs
// of its content (see v_environment).
is_vmode_env =
    (begin / end &{ return g.endsEnvironment(); }) begin_group id:identifier
                                            &{ return m.isVmode(id); }

is_hmode_env =
    e:(begin { return false; } / end &{ return g.endsEnvironment(); } { return true; }) begin_group id:identifier
                                            // the document is ended by the latex rule
                                            &{ return (m.isHmode(id) || m.isHVmode(id)) && !(e && id == "document"); }



// the arguments of the macro begun with m.beginMacro(), then its execution
//
// TeX skips the blanks after a control word; but not after the end of an expansion where the input goes on in state M
// (\newcommand\x[1]{\bfseries}: in "\x{a} b", the space is a space token): so it is skipped, not _
macro_call =
    skipped* macro_args
    {
        var macro = m.endArgs();
        var result = g.createFragment(g.macro(macro.name, macro.parsed));

        // a vertical mode macro ends the paragraph
        if (macro.mode === "V")
            g.break();

        return result;
    }



only_preamble =
    m:identifier
    { error("macro only allowed in preamble: " + m); }

unknown_macro =
    id:identifier &{ return !m.hasMacro(id); }
    { error("unknown macro: \\" + id); }



/*************/
/* expansion */
/*************/


// A macro that is defined in the document is replaced in the input by its expansion where the parser comes to it, and
// so are the \begin and \end of an environment that is defined in the document. This is zero-width, and repeated as
// long as there is something to expand: what follows is parsed as if the expansion had been in the source.
//
// So that the parser expands only what TeX would expand next,
//  - what is read without expansion uses raw_escape, not escape: raw arguments, macro names (cs_arg), the comment
//    environment, unskip_macro (which looks past braces that are not executed yet) - and expansions are not expanded
//    in the alternatives that come before one that parses them like that;
//  - a choice between text and macros begins with expand (paragraph, text_item, characters, math_primitive, the
//    lookahead of space): otherwise the alternatives that come before the one that expands would not see the expansion.
expand =
    (&(
        &{ return expandable(); }       // a quick check first: this is tried before every token
        (
            // \end{document}: the code of \AtEndDocument comes before it
            &(raw_escape end _ begin_group "document" end_group) &{ return g.useHook("enddocument"); }
          /
            raw_escape p:pos
            (
                // like LaTeX: \begin{name} is \begingroup\name, \end{name} is \endname\endgroup, with a check of the name
                begin begin_group id:identifier end_group
                &{
                    return m.isExpansion(id)
                        && replace(p - 1, offset(), "\\envbegin{" + id + "}\\" + id, "\\begin{" + id + "}", p, false);
                }
              / end begin_group id:identifier end_group
                &{
                    return m.isExpansion(id)
                        && replace(p - 1, offset(), (m.isExpansion("end" + id) ? "\\end" + id : "") + "\\envend{" + id + "}",
                                   "\\end{" + id + "}", p, false);
                }
                // a macro, with its arguments: an error in its expansion is reported after its name, like one of a
                // macro written in JavaScript (see macro_call)
              / id:identifier &{ if (!m.isExpansion(id)) return false; m.beginArgs(id); return true; }
                macro_args
                &{ return replace(p - 1, offset(), g.expansion(id, m.endArgs().parsed), "\\" + id, p + id.length); }
            )
        )
    ))*

// A macro that is defined in the document as an argument without braces, like a single token (\textbf\x): its
// expansion is the argument, so it is put in braces - with its arguments, like a macro written in JavaScript there
// takes its arguments (see arg_token).
arg_expand =
    (&(
        &{ return expandable(); }
        raw_escape p:pos id:identifier &{ if (!m.isExpansion(id)) return false; m.beginArgs(id); return true; }
        macro_args
        &{ m.endArgs(); return replace(p - 1, offset(), "{" + input.slice(p - 1, offset()) + "}", "\\" + id, p + id.length); }
    ))?

// the current position
pos =
    "" { return offset(); }



/************************/
/* macro argument rules */
/************************/


identifier "identifier" =
    $char+

// key can contain pretty much anything but = and ,
key_atom = char / digit / [-$&_/@] / ![=,] utf8_char

key
  = $(key_atom+ (sp+ key_atom+)*)

// a value in braces may contain = and , (key={a,b}); the braces are removed
key_val "key=value" =
    k:key v:(_ "=" _ @(key / begin_group @raw_text end_group / &{ error("value expected"); }))?
    { return [k, v ?? true]; }


// the arguments are in horizontal mode, but that doesn't start the paragraph that the macro is in
macro_args =
    p:("" { return g.paragraph; }) !{ g.leaveVmode(); }
    (
        &{ return m.nextArg("X") }                                                                              { m.preExecMacro(); }
      / nextArgStar

      / &{ return m.nextArg("g") }    a:(arg_group      / &{ m.argError("group argument expected") })           { m.addParsedArg(a); }
      / &{ return m.nextArg("hg") }   a:(arg_hgroup     / &{ m.argError("group argument expected") })           { m.addParsedArg(a); }
      / &{ return m.nextArg("hg-is")} a:(arg_hgroup_is  / &{ m.argError("group argument expected") })           { m.addParsedArg(a); }
      / &{ return m.nextArg("h") }    h:(horizontal     / &{ m.argError("horizontal material expected") })      { m.addParsedArg(h); }
      / &{ return m.nextArg("o?") }   o: opt_group?                                                             { m.addParsedArg(o); }

      / &{ return m.nextArg("i") }    i:(id_group       / &{ m.argError("id group argument expected") })        { m.addParsedArg(i); }
      / &{ return m.nextArg("ie") }   i:(ide_group      / &{ m.argError("id or empty group arg expected") })    { m.addParsedArg(i); }
      / &{ return m.nextArg("i?") }   i: id_optgroup?                                                           { m.addParsedArg(i); }
      / &{ return m.nextArg("k") }    k:(key_group      / &{ m.argError("key group argument expected") })       { m.addParsedArg(k); }
      / &{ return m.nextArg("k?") }   k: key_optgroup?                                                          { m.addParsedArg(k); }
      / &{ return m.nextArg("kv") }   k:(keyval_group   / &{ m.argError("key-value group expected") })          { m.addParsedArg(k); }
      / &{ return m.nextArg("kv?") }  k: keyval_optgroup?                                                       { m.addParsedArg(k); }
      / &{ return m.nextArg("csv") }  v:(csv_group      / &{ m.argError("comma-sep. values group expected") })  { m.addParsedArg(v); }

      / &{ return m.nextArg("n") }    n:(expr_arg       / &{ m.argError("num group argument expected") })       { m.addParsedArg(n); }
      / &{ return m.nextArg("n?") }   n: expr_optgroup?                                                         { m.addParsedArg(n); }
      / &{ return m.nextArg("l") }    l:(length_group   / &{ m.argError("length group argument expected") })    { m.addParsedArg(l); }
      / &{ return m.nextArg("lg?") }  l: length_group?                                                          { m.addParsedArg(l); }
      / &{ return m.nextArg("l?") }   l: length_optgroup?                                                       { m.addParsedArg(l); }
      / &{ return m.nextArg("cs") }   c:(cs_arg         / &{ m.argError("macro name expected") })               { m.addParsedArg(c); }
      / &{ return m.nextArg("reg") }  r:(register       / &{ m.argError("\\value or length expected") })        { m.addParsedArg(r); }
      / &{ return m.nextArg("r") }    r:(raw_arg        / &{ m.argError("argument expected") })                 { m.addParsedArg(r); }
      / &{ return m.nextArg("r?") }   r: raw_optarg?                                                            { m.addParsedArg(r); }
      / &{ return m.nextArg("u") }    u:(url_group      / &{ m.argError("url group argument expected") })       { m.addParsedArg(u); }

      / &{ return m.nextArg("c") }     c:(color_group          / &{ m.argError("color group expected") })       { m.addParsedArg(c); }
      / &{ return m.nextArg("c-ml") }  c:(color_modellist_group/ &{ m.argError("color model list expected") })  { m.addParsedArg(c); }
      / &{ return m.nextArg("c-ml?") } c: color_modellist_optgroup?                                             { m.addParsedArg(c); }
      / &{ return m.nextArg("c-ssp") } c:(color_setspec_group  / &{ m.argError("color set spec expected") })    { m.addParsedArg(c); }
      / &{ return m.nextArg("c-spl") } c:(color_speclist_group / &{ m.argError("color spec list expected") })   { m.addParsedArg(c); }

      / &{ return m.nextArg("cl") }   c:(coord_group    / &{ m.argError("coordinate/length group expected") })  { m.addParsedArg(c); }
      / &{ return m.nextArg("cl?") }  c: coord_optgroup?                                                        { m.addParsedArg(c); }
      / &{ return m.nextArg("v") }    v:(vector         / &{ m.argError("coordinate pair expected") })          { m.addParsedArg(v); }
      / &{ return m.nextArg("v?") }   v: vector?                                                                { m.addParsedArg(v); }
      / &{ return m.nextArg("cols") } c:(columns        / &{ m.argError("column specification missing") })      { m.addParsedArg(c); }

        // ignore spaces
      / &{ return m.nextArg("is") }   skip_space
        // the space hack: hmode_macro does it after the macro is executed
      / &{ return m.nextArg("sh") }


      // if the next char is one of optgroup or group but no branches available, continue with next rule or stop => fail the match
      / &(_ begin_optgroup) &{ return m.selectArgsBranch("[") }
      / &(_ begin_group)    &{ return m.selectArgsBranch("{") /* requirement in pegjs: balance } */ }
    )*
    { g.paragraph = p; }

// check if next possible argument is a star
nextArgStar =
      &{ return m.nextArg("s") }  _ s:"*"?   { m.addParsedArg(!!s); return !!s; }


// {identifier}
id_group        =   _ begin_group _
                        @identifier
                    _ end_group

// {identifier or empty}
ide_group       =   _ begin_group _
                        @identifier?
                    _ end_group

// {\identifier}
macro_group     =   _ begin_group _
                        raw_escape @identifier
                    _ end_group

// {\identifier} or \identifier: like TeX's undelimited arguments, a single token needs no braces
cs_arg          =   macro_group
                  / _ raw_escape @identifier


// raw arguments: their source is not parsed, it is the result, but without comments;
// these are needed for the definitions of macros in the document and their arguments,
// and for names like the ones of \label and \ref. Nothing is expanded in them, see expand.

// source with balanced groups, without comments; braces that are escaped don't count
raw_text        =   t:($[^{}\\%]+ / raw_token)*                 { return t.join(""); }

// like raw_text, up to a closing bracket outside of groups
raw_opt_text    =   t:($[^{}\\%\]]+ / raw_token)*               { return t.join(""); }

// a backslash and the character after it, so that an escaped character is no comment and no group; but not an end of
// line: after a backslash (a control space), it still ends the line
raw_token       =   $(raw_escape (!nl .)?)
                  / raw_comment
                  / begin_group t:raw_text end_group            { return "{" + t + "}"; }

// a comment is dropped along with the end of its line and the spaces at the beginning of the next line;
// but before an empty line, an end of line remains, so that the paragraph break remains as well
raw_comment     = line_comment @(&nl { return "\n"; })?

// {source}, or a single token like TeX's undelimited arguments: a macro or a character
raw_arg         =   _ begin_group @raw_text end_group
                  / _ @$(raw_escape identifier)
                  / _ @$(raw_escape .)
                  / _ @$[^ \t\r\n{}%#]

// [source]
raw_optarg      =   _ begin_optgroup
                        @raw_opt_text
                    end_optgroup

// [identifier]
id_optgroup     =   _ begin_optgroup _
                        @identifier
                    _ end_optgroup

// {key}
key_group       =   _ begin_group _
                        @key
                    _ end_group

// [key]
key_optgroup    =   _ begin_optgroup _
                        @key
                    _ end_optgroup


// [key-val list]  (key1=val1,key2=val2)
keyval_optgroup =   _ begin_optgroup
                        kv_list:(_ ',' {return null;} / _ @key_val)*
                    _ end_optgroup
                    {
                        return new Map(kv_list.filter(kv => kv != null));
                    }

// {key-val list}  (key1=val1,key2=val2)
keyval_group    =   _ begin_group
                        kv_list:(_ ',' {return null;} / _ @key_val)*
                    _ end_group
                    {
                        return new Map(kv_list.filter(kv => kv != null));
                    }

// {val1,val2,val3}
csv_group       =   _ begin_group _
                        v_list:(_ ',' {return null;} / _ @key)*
                    _ end_group
                    {
                        return v_list.filter(v => v != null);
                    }

// lengths
length_unit     =   _ @("sp" / "pt" / "px" / "dd" / "mm" / "pc" / "cc" / "cm" / "in" / "ex" / "em") !char _

  // TODO: should be able to use variables and maths: 2\parskip etc.
// a macro that is defined in the document may expand to a length, see expand
length          =   expand
                    l:float u:length_unit (plus float length_unit)? (minus float length_unit)?
                    { return new Length(g, l, u); }

// {length}
length_group    =   _ begin_group _
                        @length
                    end_group

// [length]
length_optgroup =   _ begin_optgroup _
                        @length
                    end_optgroup


// {num expression}
expr_group      =   _ begin_group
                        @num_expr
                    end_group

// {num expression}, or a single digit without braces
expr_arg        =   expr_group
                  / _ n:[0-9]                               { return Number(n); }

// [num expression]
expr_optgroup  =   _ begin_optgroup
                        @num_expr
                    end_optgroup

// {float expression}
float_group     =   _ begin_group
                        // TODO
                    end_group




// picture coordinates and vectors

// float or length
coordinate      =   _ @(length / f:float { return g.length("unitlength").mul(f) }) _

// (coord, coord)
vector          =   _ "(" x:coordinate "," y:coordinate ")" _
                    { return new Vector(x, y); }


// {coord}
coord_group     =   _ begin_group
                        @coordinate
                    end_group

// [coord]
coord_optgroup  =   _ begin_optgroup
                        @coordinate
                    end_optgroup



url_pct_encoded =   raw_escape? @$("%" hex hex)

url_char        =   char / digit / [-._~:/?#[\]@!$&()*+,;=] / "'" / url_pct_encoded
                    / &{ error("illegal char in url given"); }

// {url}
url_group       =   _ begin_group _
                        url:(!(_ end_group) @url_char)+
                    _ end_group
                    { return url.join(""); }



// {<LaTeX code/text>}
//
// An argument is a group of its own kind: a } in its text can only end a group that began in the argument, and
// everything that begins in the argument has to end there.
arg_group       =   _ arg_expand begin_group
                        s:space?
                        & { groupStart = offset(); g.enterGroup(false, "arg"); return true; }
                        p:paragraph_with_linebreak*
                        stray_end?
                    end_group
                    {
                        g.exitGroup("arg");
                        return g.createFragment(g.createText(s), p);
                    }
                  / arg_token


// a single token instead of a group, like TeX's undelimited arguments: a character, or a macro (which takes its own
// arguments, if it has any), e.g. \textbf x or \mbox\quad; like the groups, it is an argument of its own kind
arg_token       =   _ !begin_group
                    & { g.enterGroup(false, "arg"); return true; }
                    t:(
                        c:primitive                         { return g.createText(c); }
                      / escape name:identifier &{ return m.beginMacro(name, "H", "HV"); } @macro_call
                      / &{ g.exitGroup("arg"); return false; }
                    )
                    {
                        g.exitGroup("arg");
                        return g.createFragment(t);
                    }


// restricted horizontal material
horizontal      =   l:line*
                    { return g.createFragment(l); }

// restricted horizontal mode group: it can't contain vertical mode environments
arg_hgroup      =   _ arg_expand begin_group
                        s:space?
                        & { groupStart = offset(); g.enterGroup(false, "arg"); return true; }
                        h:horizontal
                    end_group
                    {
                        g.exitGroup("arg");
                        return g.createFragment(g.createText(s), h);
                    }
                  / arg_token

// restricted horizontal mode group without its leading spaces
arg_hgroup_is   =   _ arg_expand begin_group
                        skip_space
                        & { groupStart = offset(); g.enterGroup(false, "arg"); return true; }
                        h:horizontal
                    end_group
                    {
                        g.exitGroup("arg");
                        return h;
                    }
                  / arg_token


// [<LaTeX code/text>]
opt_group       =   _ begin_optgroup    & { g.enterGroup(false, "opt"); return true; }
                        p:paragraph_with_linebreak*
                        stray_end?
                    (end_optgroup / &{ error("the ] of an optional argument is missing"); })
                    {
                        g.exitGroup("opt");

                        // an empty group ([]) is [], not undefined: unlike a missing one, it is given (e.g. \item[])
                        return g.createFragment(p) ?? [];
                    }


// The \end of a vertical mode environment ends the paragraphs (see is_vmode_env), but here, it ends no environment
// that began in this group or argument: Generator.end() reports the error.
stray_end       =   skip_all_space &(raw_escape end) escape @(id:end_env { g.end(id); })



// calc expressions //


// \value{counter}
value           =   escape "value" @id_group

// a register, for \the and \showthe: a counter as \value{counter}, or a length \name
register        =   _ c:value                               { return { counter: c }; }
                  / _ escape l:identifier _                 { return { length: l }; }

// \real{<float>}
real            =   escape "real" _
                    begin_group _ @float _ end_group



// a macro that is defined in the document may expand to a number, see expand
num_value       =   expand
                    @(
                        "(" @num_expr ")"
                      / integer
                      / real
                      / c:value                             { return g.counter(c); }
                    )

num_factor      =   s:("+"/"-") _ n:num_factor              { return s == "-" ? -n : n; }
                  / num_value

num_term        =   head:num_factor tail:(_ ("*" / "/") _ num_factor)*
                {
                    var result = head, i;

                    for (i = 0; i < tail.length; i++) {
                        if (tail[i][1] === "*") { result = Math.trunc(result * tail[i][3]); }
                        if (tail[i][1] === "/") { result = Math.trunc(result / tail[i][3]); }
                    }

                    return Math.trunc(result);
                }

num_expr        =   _ head:num_term tail:(_ ("+" / "-") _ num_term)* _
                {
                    var result = head, i;

                    for (i = 0; i < tail.length; i++) {
                        if (tail[i][1] === "+") { result += tail[i][3]; }
                        if (tail[i][1] === "-") { result -= tail[i][3]; }
                    }

                    return result;
                }



// xcolor expressions //

// {color expression}
color_group             =   _ begin_group
                                @color
                            end_group

// {color model-list}
color_modellist_group   =   _ begin_group
                                @model_list
                            end_group

// [color model-list]
color_modellist_optgroup=   _ begin_optgroup
                                @model_list
                            end_optgroup

// {color spec-list}
color_setspec_group     =   _ begin_group
                                @color_set_spec
                            end_group

// {color set spec}
color_speclist_group    =   _ begin_group
                                @color_spec_list
                            end_group



color           = (c_ext_expr / c_expr / c_name) func_expr*

c_ext_expr      = core_model ("," div:int)? ":" c_expr "," float (";" c_expr "," float)*

c_expr          = c_prefix? c_name c_mix_expr? c_postfix?

c_mix_expr      = "!" c_pct ("!" c_name "!" c_pct)* ("!" c_name)?

func_expr       = fn ("," fn_arg)*

fn              = ">" ("wheel" / "twheel")

fn_arg          = float     // TODO...


c_prefix        = m:"-"* { return m.length % 2 == 0; }

c_name          = $(char / digit)+ / $(".")

c_pct           = float

c_postfix       = "!!" (m:"+"+ / "[" int "]")


color_model     = core_model / int_model / dec_model / pseudo_model

core_model      = "rgb" / "cmyk" / "cmy" / "hsb" / "gray"

int_model       = "RGB" / "HTML" / "HSB" / "Gray"

dec_model       = "Hsb" / "tHsb" / "wave"

pseudo_model    = "named"

c_type          = "named" / "ps"


model_list      = core:(core_model ":")? cm:color_model cml:("/" color_model)*
                {
                    if (core) core = core[0];

                    var list = [ cm ];
                    cml.forEach(m => list.push(m[1]));

                    return {
                        core: core,
                        models: list
                    }
                }


// a value of the HTML model (RRGGBB) is kept as a string: it would not survive as a number
color_spec      = $(hex hex hex hex hex hex) !(char / digit)
                / f:float fl:((_ "," _ / sp+) @float)* !(char / digit)
                  { return [ f, ...fl ]; }
                / c_name

color_spec_list = cs:color_spec csl:("/" color_spec)*
                {
                    var list = [ cs ];
                    csl.forEach(s => list.push(s[1]));
                    return list;
                }

color_set_spec  = n:c_name "," s:color_spec_list sl:(";" _ c_name "," color_spec_list)*
                {
                    var list = [ { name: n, speclist: s } ];

                    sl.forEach(s => list.push({
                        name: s[2],
                        speclist: s[4]
                    }));

                    return list;
                }







// tables

// {column specification} of a table (tabular); returns the ColumnSpecs (see Tables):
//   l, c, r        a column, its cells left-aligned, centered, right-aligned
//   p{width}       a column of paragraphs of that width
//   |              a vertical rule
//   @{text}        text between two columns, in place of the space between them
//   *{n}{columns}  n times these columns
columns =
    _ begin_group c:column_spec _ end_group
    { return c; }

column_spec =
    c:(_ @column)*
    { return c.flat(); }

// (a macro that is defined in the document may expand to columns, see expand)
column =
    expand
    @(
        a:[lcr]                                 { return { type: "column", align: a }; }
      / "p" w:length_group                      { return { type: "column", align: "p", width: w }; }
      / "|"                                     { return { type: "rule" }; }
      / "@" s:column_sep                        { return s; }
      / "*" n:expr_group c:columns              { return Array.from({ length: n }, () => c).flat(); }
    )

// the {text} of an @-expression: an argument like arg_group, its output is repeated in every row of the table;
// \extracolsep{length} at its beginning adds space between the columns that follow
column_sep =
    _ begin_group                             & { g.enterGroup(false, "arg"); return true; }
        skip:extracolsep?
        s:space?
        p:paragraph_with_linebreak*
        stray_end?
    end_group
    {
        g.exitGroup("arg");
        return { type: "sep", content: g.createFragment(g.createText(s), p), skip: skip ?? undefined };
    }

extracolsep =
    _ escape "extracolsep" !char _ begin_group _
        l:(length / escape "fill" !char _ { return "fill"; })
    end_group
    { return l; }


// The cells of a table: this is how the content of a table is parsed, from where it begins (see text) up to where it
// ends.
//
// A cell is not part of the paragraph that the table is in: what is parsed is added to the current cell of the
// innermost table (a table may begin in a cell). & and \\ (see text_item) tell the generator to go on to the next
// cell or row.
//
// returns what ended the table: its output, and what follows it in the same rule (see h_environment)
cells =
    t:("" { return g.beginCells(); })
    after:(&{ return !t.ended; } c:cell_content { if (t.ended) return c; g.addToCell(c); })*
    &{ g.endCells(t); return after.length > 0; }
    { return g.createFragment(after); }

// like in an argument (paragraph_with_linebreak), but a paragraph can only end in a column of paragraphs
cell_content =
      text_item
    / @vmode_macro _                            // spaces don't count after vertical material
    / break
    {
        if (g.atCellStart())
            return undefined;

        return g.inParagraphCell() ? g.create(Elements.linebreak) : g.createText(g.sp);
    }

// \\[space] ends a row of a table
row_end =
    _ escape raw_escape _ "*"? _
    l:(begin_optgroup _ @length end_optgroup)?
    { g.endRow(l ?? undefined); return undefined; }



// **** macros the parser has to know about due to special parsing that is neccessary **** //


// verb - one-line verbatim text

verb            =   "verb" s:"*"? _ !char
                    b:.
                        v:$(!nl t:. !{ return b == t; })*
                    e:(. / EOF)     // a newline or the end of the input: the end delimiter is missing
                    {
                        b == e || error("\\verb is missing its end delimiter: " + b);
                        if (s)
                            v = v.replace(/ /g, g.visp);

                        return g.createVerbatim(v);
                    }




/****************/
/* environments */
/****************/

// An environment is a group that executes the macro \<env> at its beginning and \end<env> at its end. One that is
// defined in the document is expanded instead (see expand): to its code, and to \envbegin and \envend, which are
// just its group.

// returns the group of the environment
begin_env "\\begin" =
    // escape already eaten by macro rule
    begin
    begin_group
        id:(id:identifier { g.begin(id); return id; })      // an action: an error is reported at the name
        s:nextArgStar?
    end_group
    {
        return g.environment(s);
    }

// returns the name of the environment
end_env "\\end" =
    // escape already eaten by macro rule
    end
    begin_group id:identifier _ s:"*"? end_group
    {
        return id + (s ? "*" : "");
    }


// trivlists: center, flushleft, flushright, verbatim, tabbing, theorem
// lists: itemize, enumerate, description, verse, quotation, quote, thebibliography
//
// both, lists and trivlists, add a \par at their beginning and end, but do not indent
// if no other \par (or empty line) follows them.
//
// all other environments are "inline" environments, and those indent


// A horizontal mode environment is just a group: its macro is executed, and what follows is still part of
// the paragraph (or of whatever the environment is in).
// potential spaces after \begin and \end have to be added explicitely
h_environment =
    em:(                                                    // environment macro output: \<id> or \end<id>
        begin_env
        macro_args                                          // parse macro args (which now become environment args)
        { return g.beginEnvironment(m.endArgs().parsed, false); }   // then execute macro with args
      /
        id:end_env
        { return g.end(id); }                               // end the group before the space after \end is created
    )
    !{ em.length > 0 && g.leaveVmode(); }                   // see text
    // after output, the space is not at the beginning of a cell of a table (where space ignores it): the output
    // isn't in the cell yet
    s:(s:space { return em.length > 0 ? g.brsp : s; })?
    {
        return g.createFragment(em, g.createText(s));
    }


// A vertical mode environment: its content is paragraphs, or the items of a list, up to its \end. If the \end is
// missing, what follows (e.g. the } of an argument, or the end of the document) reports the environment that is
// not ended, see Generator.exitGroup().
//
// returns the output of the environment
v_environment =
    begin_env  !{ g.break(); }
    macro_args                                              // parse macro args (which now become environment args)
    before:("" { return g.beginEnvironment(m.endArgs().parsed, true); })  // then execute macro with args
    content:(&{ return g.inList(); } @list_items / paragraph*)
    @(skip_all_space escape @(id:end_env { return g.end(id, before, content); }))?


// The content of a list: vertical space, then the items. An item is an \item, which the paragraphs stop at in a list
// (see vmode_macro), and the paragraphs after it.
//
// returns the items
list_items =
    (p:paragraph { g.beforeItems(p); })*
    @(
        skip_all_space escape &("item" !char) name:identifier &{ return m.beginMacro(name, "V"); } macro_call
        content:paragraph*
        { return g.endItem(content); }
    )*



// comment

// the comment environment is skipped like a comment (see the comment rule); it starts with the escape
// rule rather than the literal "\\begin" so that failing it is cheap: it is tried at every whitespace
comment_env "comment environment" =
    raw_escape "begin" _ "{comment}"
        (!end_comment .)*
    end_comment _
    { return undefined; }

end_comment = raw_escape "end" _ "{comment}"




/**********/
/*  math  */
/**********/


math =
    inline_math / display_math

inline_math =
    math_shift            m:$math_primitive+ math_shift            { return g.parseMath(m, false); }
    / escape "("          m:$math_primitive+ escape ")"            { return g.parseMath(m, false); }

display_math =
    math_shift math_shift m:$math_primitive+ math_shift math_shift { return g.parseMath(m, true); }
    / escape left_br      m:$math_primitive+ escape right_br       { return g.parseMath(m, true); }


math_primitive =
    expand
    (
        primitive
      / alignment_tab
      / superscript
      / subscript
      / escape identifier
      / escape [;:>!|*]                 // math spacing, \| and \* (KaTeX knows them)
      / begin_group _ end_group
      / begin_group math_primitive+ end_group
      / sp / nl / linebreak / comment
    )


// shortcut
_                           = skip_space

/* kind of keywords */

begin                       = "begin"    !char _   {}
end                         = "end"      !char _   {}

par                         = "par"      !char     {}

plus                        = "plus"     !char _   {}
minus                       = "minus"    !char _   {}

endinput                    = "endinput" !char _   .*


/* syntax tokens - TeX's first catcodes that generate no output */

escape                      = (&"\\" expand)? "\\"                { return undefined; }       // catcode 0 (see expand)
raw_escape                  = "\\"                              { return undefined; }       // (without expansion)
begin_group                 = "{"                               { return undefined; }       // catcode 1
end_group                   = "}"                               { return undefined; }       // catcode 2
math_shift      "math"      = "$"                               { return undefined; }       // catcode 3
alignment_tab               = "&"                               { return undefined; }       // catcode 4

macro_parameter "parameter" = "#"                               { return undefined; }       // catcode 6
superscript                 = "^"                               { return undefined; }       // catcode 7
subscript                   = "_"                               { return undefined; }       // catcode 8
ignore                      = "\0"                              { return undefined; }       // catcode 9

EOF             "EOF"       = !. / raw_escape endinput




/* space handling */

nl              "newline"   = "\r\n" / [\r\n\u2028\u2029]                                   // catcode 5 (windows, os x, linux, unicode)
sp              "whitespace"= [ \t]                                                         // catcode 10

// including the newline and spaces at the beginning of the next line
line_comment    "comment"   = "%" (!nl .)* (nl sp* / EOF)                                   // catcode 14

comment         "comment"   = (line_comment / comment_env)                                  // comment is a line_comment or the comment environment

// What TeX's input processor makes of blanks and ends of line depends on its state, see texState():
//  - in state M, a blank or an end of line is a space token,
//  - in state N, an end of line (an empty line) is \par,
//  - all other blanks and ends of line are skipped, like comments.
// The character is matched first, so that the state is only computed where it matters.
space_token         "space" = sp            &{ return texState(offset() - 1) === "M"; }
                            / c:$nl         &{ return texState(offset() - c.length) === "M"; }
par_token "paragraph break" = c:$nl         &{ return texState(offset() - c.length) === "N"; }
                            / escape par
skipped            "spaces" = sp            &{ return texState(offset() - 1) !== "M"; }
                            / c:$nl         &{ return texState(offset() - c.length) === "S"; }
                            / comment

// skip spaces and comments, but never a paragraph break (like TeX skips spaces, e.g. before an argument);
// this is space_token? skipped*, since after a space token and after anything skipped, the state is S or N
skip_space      "spaces"    = (sp
                            / c:$nl         &{ return texState(offset() - c.length) !== "N"; }
                            / comment)*                         { return undefined; }
skip_all_space  "spaces"    = (sp / nl / comment)*              { return undefined; }

// blanks, ends of line and comments up to the end of the input, where they end the paragraph and are no space;
// but only with an end of line or a comment: a blank right before the end is a space, since Generator.macro()
// turns the trailing blanks and end of line of an expansion for the start rule fragment into one blank
trailing_space              = sp* (nl / comment) skip_all_space EOF

// a space token that is output, and the blanks that are skipped after it; but nothing at a paragraph break,
// before \\ and \unskip, which remove the space before them, at the end of a cell of a table (before &), and at
// the end of the paragraph or document.
// In vertical mode, TeX ignores spaces, and so does a cell of a table at its beginning: there is no output.
space           "spaces"    = !trailing_space
                              space_token
                              skip_space
                              (&"\\" expand)?
                              !(
                                  par_token
                                / linebreak_core
                                / unskip_macro_core
                                / alignment_tab
                                / end_doc
                                  // (an environment defined in the document: what its code begins with)
                                / escape ("envbegin" begin_group identifier end_group escape)* (is_vmode / is_vmode_env)
                              )
                              {
                                lastSpace = range().end;
                                return (g.inVmode() || g.atCellStart()) ? undefined : g.brsp;
                              }

// a backslash at the end of a line is a control space as well (\^^M); the next line starts in state N
ctrl_space  "control space" = escape (sp / nl) skip_space       { lastSpace = range().end; return g.brsp; }  // latex.ltx, line 540

nbsp        "non-brk space" = "~"                               { lastSpace = range().end; return g.nbsp; }  // catcode 13 (active)

// \par or empty lines, with the spaces and comments around them
//
// a break can only start with a space, a newline, a comment, or an escape (\par, comment environment);
// the lookahead rejects everything else at once - this rule is tried at every space in the document
break     "paragraph break" = &[ \t\n\r\u2028\u2029%\\]
                              skip_space (par_token skip_space)+

// \\ and \newline remove the space before them (\unskip) and skip the spaces after them (\ignorespaces)
linebreak       "linebreak" = _ @linebreak_core
linebreak_core              = escape
                              l:(
                                  raw_escape _ '*'? _
                                  @(begin_optgroup _
                                        @length
                                    end_optgroup _)?
                                / "newline" !char _             { return null; }
                              )
                              {
                                return l ? g.createBreakSpace(l)
                                         : g.create(Elements.linebreak);
                              }


// macros that remove the space(s) before them (\put and \unskip), also across the beginning or end of a group
// (\\ and \newline are handled by linebreak above)
// the end of a table unskips, too: no space at the end of its last cell (\endtabular: e.g. in the code of an environment)
unskip_macro                = _ unskip_macro_core
unskip_macro_core           = ((begin_group / end_group) skipped*)*   // walk through any spaces and braces
                              raw_escape (("put" / "unskip" / "tabularnewline") !char
                                         / (end / "endtabular" !char) &{ return g.inCell(); })


/* syntax tokens - LaTeX */

// Note that these are in reality also just text! I'm just using a separate rule to make it look like syntax, but
// brackets do not need to be balanced.

begin_optgroup              = "["                               { return undefined; }
end_optgroup                = "]"                               { return undefined; }


/* text tokens - symbols that generate output */

char        "letter"        = c:[a-z]i                          { return g.character(c); }  // catcode 11
digit       "digit"         = n:[0-9]                           { return g.character(n); }  // catcode 12 (other)
punctuation "punctuation"   = p:[.,;:\*/()!?=+<>]               { return g.character(p); }  // catcode 12
quotes      "quotes"        = q:[`']                            { return g.textquote(q); }  // catcode 12
left_br     "left bracket"  = b:"["                             { return g.character(b); }  // catcode 12
right_br    "right bracket" = b:"]"                             { return g.character(b); }  // catcode 12

utf8_char   "utf8 char"     = !(sp / nl / raw_escape / begin_group / end_group / math_shift / alignment_tab / macro_parameter /
                                superscript / subscript / ignore / comment / begin_optgroup / end_optgroup /* primitive */)
                               u:.                              { return g.character(u); }  // catcode 12 (other)

hyphen      "hyphen"        = "-"                               { return g.hyphen(); }

ligature    "ligature"      = l:("ffi" / "ffl" / "ff" / "fi" / "fl" / "---" / "--"
                                / "``" / "''" / "!´" / "?´" / "<<" / ">>")
                                                                { return g.ligature(l); }

ctrl_sym    "control symbol"= escape c:[$%#&{}_\-,/@]           { return g.controlSymbol(c); }


// returns a unicode char/string
symbol      "symbol macro"  = escape name:identifier &{ return g.hasSymbol(name); } skipped*     // see macro_call
                            {
                                return g.symbol(name);
                            }


diacritic "diacritic macro" =
    escape d:$(char !char / !char .)                          & { return g.hasDiacritic(d); }
    _
    c:(begin_group @primitive? end_group / primitive)           { return g.diacritic(d, c); }



/* TeX language */

// \symbol{}= \char
// \char98  = decimal 98
// \char'77 = octal 77
// \char"FF = hex FF
// ^^FF     = hex FF
// ^^^^FFFF = hex FFFF
// ^^c      = if charcode(c) < 64 then fromCharCode(c+64) else fromCharCode(c-64)
charsym     = escape "symbol"
              begin_group _ i:integer _ end_group               { return String.fromCharCode(i); }
            / escape "char" i:integer                           { return String.fromCharCode(i); }
            / "^^^^" i:hex16                                    { return String.fromCharCode(i); }
            / "^^"   i:hex8                                     { return String.fromCharCode(i); }
            / "^^"   c:.                                        { c = c.charCodeAt(0);
                                                                  return String.fromCharCode(c < 64 ? c + 64 : c - 64); }


integer     =     i:int                                         { return parseInt(i, 10); }
            / "'" o:oct                                         { return parseInt(o, 8); }
            / '"' @(hex16/hex8)


hex8  "8bit hex value"  = h:$(hex hex)                          { return parseInt(h, 16); }
hex16 "16bit hex value" = h:$(hex hex hex hex)                  { return parseInt(h, 16); }

int   "integer value"   = $[0-9]+
oct   "octal value"     = $[0-7]+
hex   "hex digit"       = [a-f0-9]i

float "float value"     = f:$(
                            [+\-]? (int ('.' int?)? / '.' int)
                          )                                     { return parseFloat(f); }
