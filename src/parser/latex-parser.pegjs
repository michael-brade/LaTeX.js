{{
    import { Length, Vector } from '../types.ts';
    import { Elements } from '../generator/generator.ts';
}}

// per-parse init
{
    let g = options.generator;
    let m = g.macroManager;
    g.setErrorFn(error);

    // to expand macros that are defined in the document, the generator parses their body with a nested run
    // of this parser (peg$parse is this very function): see the fragment rules
    g.setParseFn((source, startRule) => peg$parse(source, { ...options, generator: g, startRule }));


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

    // The expansion of a macro (start rules fragment_*) continues a line, so it starts in state M.
    const startState = options.startRule?.startsWith("fragment_") ? "M" : "N";

    // the same position is asked for repeatedly by the alternatives of the rules, so remember the last answer
    let statePos = -1;
    let stateAt;

    function texState(pos)
    {
        if (pos === statePos)
            return stateAt;

        // the next position in a run of blanks, which are asked for one after the other: a blank leaves state N as it
        // is, and leads to state S otherwise (this keeps a long run of blanks from taking quadratic time)
        if (pos === statePos + 1 && (input[statePos] === " " || input[statePos] === "\t")) {
            statePos = pos;
            stateAt = stateAt === "N" ? "N" : "S";
            return stateAt;
        }

        let i = pos;
        while (i > 0 && (input[i - 1] === " " || input[i - 1] === "\t"))
            --i;

        const blanks = i < pos;
        const c = input.charCodeAt(i - 1);                  // \n, \r, and the unicode line and paragraph separators

        statePos = pos;
        stateAt = i === 0                           ? (blanks && startState === "M" ? "S" : startState)
                : c === 10 || c === 13 ||
                  c === 0x2028 || c === 0x2029      ? "N"
                : blanks || endsWithControlWord(i)  ? "S"   // after a space, a control space, a control word
                :                                     "M";
        return stateAt;
    }

    // does a control word (\name) end at position i? With an even number of backslashes before the letters, these
    // are linebreaks (\\) and the letters are text.
    function endsWithControlWord(i)
    {
        let j = i;
        while (j > 0 && /[a-z]/i.test(input[j - 1]))
            --j;

        let k = j;
        while (k > 0 && input[k - 1] === "\\")
            --k;

        return j < i && (j - k) % 2 === 1;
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
    (begin_doc / unknown_preamble_macro / &{ error("expected \\begin{document}") })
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


// preamble starts with P macro, then only HV and P macros in preamble
with_preamble =
    skip_all_space escape &is_preamble

// macros that the parser handles itself are known, too, even though they are not allowed here
unknown_preamble_macro =
    !primitive !linebreak_core escape !begin !end !par !verb !endinput unknown_macro

begin_doc =
    escape begin _ begin_group "document" end_group

end_doc =
    escape end _ begin_group "document" end_group


// parses everything between \begin{document} and \end{document}; returns the generator
//
// Output: what is parsed is either returned by its rule, like the text of a paragraph, or, where environments may
// begin and end, it is added to the output of the generator with g.emit(): that is the content of the innermost
// environment (or list item, or argument) that is not ended yet - which is nothing the grammar knows, because
// a \begin and its \end do not have to be in the same piece of source (see v_environment).
document =
    & { g.enterGroup(false, "document"); g.useHook("begindocument"); return true; }   // \AtBeginDocument
    skip_all_space            // drop spaces at the beginning of the document
    (p:paragraph { g.emit(p); })*
    skip_all_space            // drop spaces at the end of the document
    !{ g.useHook("enddocument"); }                                                  // \AtEndDocument
    {
        g.createDocument(g.endDocument());
        g.logUndefinedRefs();
        return g;
    }



// The expansion of a macro that is defined in the document (\newcommand etc.), as horizontal or as vertical
// material: these are start rules for the nested parse of Generator.expand().
//
// A macro body is not a group, so declarations in it stay in effect after it. It may also begin groups and
// environments that it doesn't end, and the other way round.

// what is parsed is returned: vertical material in it has to be complete; but in vertical mode, until the paragraph
// starts, it is added to the output, e.g. the space of a \vspace at the beginning. The rest belongs to that paragraph:
// an empty line in it is a linebreak (see paragraph_with_linebreak), and the paragraph goes on after it.
// If a table starts the paragraph, its cells are levels of the output, and what follows is added to them: so the
// output of the expansion is collected below them
fragment_h =
    levels:("" { return g.outputLevels; })
    start:(
        &{ return g.inVmode(); }
        p:paragraph_with_linebreak              { if (g.inVmode()) g.emit(p); else return p; }
    )*
    par:("" { g.beginCapture(levels); return g.paragraph; })
    (p:paragraph_with_linebreak { g.emit(p); })*
    fragment_end
    { g.paragraph = par; return g.createFragment(start, g.endCapture()); }

// the paragraphs are added to the output
fragment_v =
    skip_all_space
    (p:paragraph { g.emit(p); })*
    skip_all_space
    fragment_end
    { return undefined; }

fragment_end =
    EOF / &{ error("illegal use of a macro or of a character"); }


// Like in TeX, a paragraph starts at its first horizontal material, i.e. its first output or \noindent. Until then it
// is in vertical mode, where spaces are ignored and lengths can be set that it uses.
paragraph =
    !{ g.enterVmode(); }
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
    text
    / p:("" { return g.paragraph; })            // vertical material may contain other paragraphs
      v:vmode_macro                             { g.paragraph = p; return v; }
    / break
      {
          if (!g.inVmode()) {
              g.break();
              return g.create(Elements.linebreak);
          }
      }


// a line in restricted horizontal mode: there, \\ does nothing but remove the spaces around it, and \par (or an
// empty line) does nothing at all - the space token before it remains
line =
    linebreak                                   { return undefined; }
    / s:space_token? break                      { return s !== null ? g.createText(g.sp) : undefined; }
    / text


text "text" =
    // a table was begun, e.g. by a macro, and nothing is parsing its cells here yet
    &{ return g.cellsFollow(); } @cells
    / text_item

text_item "text" =
    // in vertical mode, spaces are ignored, and the first output starts the paragraph
    // at the beginning of a table cell, spaces are ignored, too
    &{ return g.inVmode() || g.atCellStart(); } @space
    // in a cell of a table, \\ ends the row, it is no linebreak
    / &{ return g.inCell(); } @row_end
    /
    t:(
        characters
      / linebreak
      / math_environment
      / hmode_macro
      / math
    )                                           { t != undefined && g.leaveVmode(); return t; }

    // groups
    / begin_group                             & { g.enterGroup(true, "brace"); return true; } // copy attributes
      s:space?                                  { groupStart = range().end; return g.createText(s); }
    / end_group                               & { return g.endBraceGroup(); }   // not the } of an argument
      s:space?                                  { return g.createText(s); }

    // & ends a cell of a table, and it is an error anywhere else
    / skip_all_space @(alignment_tab            { g.nextCell(); })


characters =
    p:(
        ligature
      / primitive
      / skipped                                 { return undefined; }   // blanks that TeX skips, and comments
      / &unskip_macro space_token               { return undefined; }   // \unskip removes the space before it
    )+                                          { return g.createText(p.join("")); }


// this rule must always return a string
primitive "primitive" =
      char
    / space                                     { return g.sp; }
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
    @(
        name:identifier &{ return m.beginMacro(name, "HV", "V"); } !{ g.enterVmode(); } @macro_call
      / &is_vmode_env @v_environment
    )



is_preamble =
    id:identifier &{ return m.isPreamble(id); }

is_vmode =
    id:identifier &{ return m.isVmode(id); }


// \begin or \end of an environment of that mode; an \end that does not end an environment here is just the
// end of what is being parsed (see g.endsEnvironment())
is_vmode_env =
    (begin / end &{ return g.endsEnvironment(); }) begin_group id:identifier
                                            &{ return m.isVmode(id); }

is_hmode_env =
    e:(begin { return false; } / end &{ return g.endsEnvironment(); } { return true; }) begin_group id:identifier
                                            // the document is ended by the latex rule
                                            &{ return (m.isHmode(id) || m.isHVmode(id)) && !(e && id == "document"); }



// the arguments of the macro begun with m.beginMacro(), then its expansion
macro_call =
    _ macro_args
    {
        var macro = m.endArgs();
        var result = g.createFragment(g.macro(macro.name, macro.parsed));

        // a vertical mode macro ends the paragraph; one that is defined in the document did that in its expansion
        if (macro.mode === "V" && !m.isExpansion(macro.name))
            g.break();

        return result;
    }



only_preamble =
    m:identifier
    { error("macro only allowed in preamble: " + m); }

unknown_macro =
    id:identifier &{ return !m.hasMacro(id); }
    { error("unknown macro: \\" + id); }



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
      / &{ return m.nextArg("r") }    r:(raw_arg        / &{ m.argError("argument expected") })                 { m.addParsedArg(r[0]); }
      / &{ return m.nextArg("rb") }   r:(raw_arg        / &{ m.argError("argument expected") })                 { m.addParsedArg(r); }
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
                        escape @identifier
                    _ end_group

// {\identifier} or \identifier: like TeX's undelimited arguments, a single token needs no braces
cs_arg          =   macro_group
                  / _ escape @identifier


// raw arguments: their source is not parsed, it is the result, but without comments;
// these are needed for the definitions of macros in the document and their arguments,
// and for names like the ones of \label and \ref.

// source with balanced groups, without comments; braces that are escaped don't count
raw_text        =   t:($[^{}\\%]+ / raw_token)*                 { return t.join(""); }

// like raw_text, up to the first paragraph break: raw_par is tried at each token, so an end of line is a
// token of its own; returns [source, macros]: the macros (and environments) used outside of groups, see raw_macro
raw_htext       =   t:(!raw_par @($[^{}\\%\n\r\u2028\u2029]+ / $nl / raw_macro / raw_token))*
                    {
                        // the tokens are source text, except the ones of raw_macro; a dropped comment is null
                        return [
                            t.map(s => Array.isArray(s) ? s[0] : s ?? "").join(""),
                            t.filter(s => Array.isArray(s)).map(s => s[1])
                        ];
                    }

// a macro, or the beginning or end of an environment: [source, name], with the name of the environment;
// in a macro body, they decide whether the body is vertical material, see Generator._bodyMode()
raw_macro       =   escape (begin / end)
                    begin_group
                        name:identifier "*"?
                    end_group                                   { return [text(), name]; }
                  / escape name:identifier                      { return [text(), name]; }

// like raw_text, up to a closing bracket outside of groups
raw_opt_text    =   t:($[^{}\\%\]]+ / raw_token)*               { return t.join(""); }

// a backslash and the character after it - but not an end of line: after a backslash (a control space), it still
// ends the line, so that raw_par sees an empty line after it
raw_token       =   $(escape (!nl .)?)
                  / raw_comment
                  / begin_group t:raw_text end_group            { return "{" + t + "}"; }

// a comment is dropped along with the end of its line and the spaces at the beginning of the next line;
// but before an empty line, an end of line remains, so that the paragraph break remains as well
raw_comment     = line_comment @(&nl { return "\n"; })?


// the beginning of a paragraph break: \par, or the end of a line, or of a comment that is followed by an empty line
raw_par         =   $(escape par)
                  / $(nl sp* &nl)
                  / line_comment &nl                            { return "\n"; }

// {source}, or a single token like TeX's undelimited arguments: a macro or a character
// returns [source, mode, macros]
//  - mode:   "V" if the source contains a paragraph break outside of groups, "H" otherwise
//  - macros: the names of the macros and environments used outside of groups. With mode "H", they can still make
//            the source vertical material, see Generator._bodyMode(); with mode "V", that is already decided, so
//            the ones after the paragraph break are missing
raw_arg         =   _ begin_group h:raw_htext v:(p:raw_par t:raw_text { return p + t; })? end_group
                                                                { return [h[0] + (v ?? ""), v ? "V" : "H", h[1]]; }
                  / _ r:$(escape par)                           { return [r, "V", []]; }
                  / _ r:$(escape identifier)                    { return [r, "H", [r.slice(1)]]; }
                  / _ r:$(escape .)                             { return [r, "H", []]; }
                  / _ r:$[^ \t\r\n{}%#]                         { return [r, "H", []]; }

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
length_unit     =   _ @("sp" / "pt" / "bp" / "px" / "dd" / "mm" / "pc" / "cc" / "cm" / "in" / "ex" / "em") !char _

  // TODO: should be able to use variables and maths: 2\parskip etc.
length          =   l:float u:length_unit (plus float length_unit)? (minus float length_unit)?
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



url_pct_encoded =   escape? @$("%" hex hex)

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
// everything that begins in the argument has to end there. Its content is added to the output while it is
// parsed (see document), so the argument collects it.
arg_group       =   _ begin_group
                        s:space?
                        & { groupStart = offset(); g.beginArgument("arg"); return true; }
                        (p:paragraph_with_linebreak { g.emit(p); })*
                    end_group
                    {
                        var p = g.endArgument("arg");

                        s != undefined && p.unshift(g.createText(s));
                        return g.createFragment(p);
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

// restricted horizontal mode group: it can't contain vertical mode environments, which add their nodes to the output
// with g.emit(); everything in it is returned by its rules. So unlike in arg_group, there is nothing to capture, and
// g.enterGroup() is enough instead of g.beginArgument()
arg_hgroup      =   _ begin_group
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
arg_hgroup_is   =   _ begin_group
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
opt_group       =   _ begin_optgroup    & { g.beginArgument("opt"); return true; }
                        (p:paragraph_with_linebreak { g.emit(p); })*
                    (end_optgroup / &{ error("the ] of an optional argument is missing"); })
                    {
                        // an empty group ([]) is [], not undefined: unlike a missing one, it is given (e.g. \item[])
                        return g.createFragment(g.endArgument("opt")) ?? [];
                    }



// calc expressions //


// \value{counter}
value           =   escape "value" @id_group

// a register, for \the and \showthe: a counter as \value{counter}, or a length \name
register        =   _ c:value                               { return { counter: c }; }
                  / _ escape l:identifier _                 { return { length: l }; }

// \real{<float>}
real            =   escape "real" _
                    begin_group _ @float _ end_group



num_value       =   "(" @num_expr ")"
                  / integer
                  / real
                  / c:value                                 { return g.counter(c); }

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

column =
      a:[lcr]                                   { return { type: "column", align: a }; }
    / "p" w:length_group                        { return { type: "column", align: "p", width: w }; }
    / "|"                                       { return { type: "rule" }; }
    / "@" s:column_sep                          { return s; }
    / "*" n:expr_group c:columns                { return Array.from({ length: n }, () => c).flat(); }

// the {text} of an @-expression: an argument like arg_group, its output is repeated in every row of the table;
// \extracolsep{length} at its beginning adds space between the columns that follow
column_sep =
    _ begin_group                             & { g.beginArgument("arg"); return true; }
        skip:extracolsep?
        s:space?
        (p:paragraph_with_linebreak { g.emit(p); })*
    end_group
    {
        var p = g.endArgument("arg");

        s != undefined && p.unshift(g.createText(s));
        return { type: "sep", content: g.createFragment(p), skip: skip ?? undefined };
    }

extracolsep =
    _ escape "extracolsep" !char _ begin_group _
        l:(length / escape "fill" !char _ { return "fill"; })
    end_group
    { return l; }


// The cells of a table: this is how the content of a table is parsed, from where it begins
// (see h_environment and text) up to where it ends, or to the end of the source.
//
// A cell is not part of the paragraph that the table is in, so nothing is returned for it: like in an
// environment, everything is added to the output that the generator collects for the current cell.
// & and \\ (see text_item) tell the generator to go on to the next cell or row, in whatever source
// they are parsed.
//
// returns what follows the table in the piece of source that ended it
cells =
    t:("" { return g.beginCells(); })
    after:(
        (&{ return !t.ended; } c:cell_content   { if (t.ended) return c; g.emit(c); })+
      / &{ g.endCells(t); return false; }
    )
    { g.endCells(t); return g.createFragment(after); }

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
    _ escape "\\" _ "*"? _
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

// \begin{env} and \end{env} are parsed, and executed, independently of each other: the generator keeps track of
// the environments that are not ended yet. So they don't have to be in the same piece of source: a macro that
// is defined in the document may begin an environment that another one ends.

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


// A vertical mode environment collects the paragraphs, the generator adds its output when it ends.
//
// The content is parsed here, as paragraphs, whatever the environment is in (e.g. an argument), as long as the
// environment is not ended. If the source ends before, the content goes on in the source around it, and is
// parsed as what that happens to be.
v_environment =
    env:begin_env  !{ g.break(); }
        macro_args                                          // parse macro args (which now become environment args)
        ("" { g.beginEnvironment(m.endArgs().parsed, true); })  // then execute macro with args
        (&{ return !env.ended; } p:paragraph { g.emit(p); })*
    {
        return undefined;
    }
    /
    id:end_env
    {
        g.end(id);
        return undefined;
    }



// comment

// the comment environment is skipped like a comment (see the comment rule); it starts with the escape
// rule rather than the literal "\\begin" so that failing it is cheap: it is tried at every whitespace
comment_env "comment environment" =
    escape "begin" _ "{comment}"
        (!end_comment .)*
    end_comment _
    { return undefined; }

end_comment = escape "end" _ "{comment}"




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
    primitive
    / alignment_tab
    / superscript
    / subscript
    / escape identifier
    / escape [;:>!|*]                   // math spacing, \| and \* (KaTeX knows them)
    / begin_group _ end_group
    / begin_group math_group_primitive+ end_group
    / sp / nl / linebreak / comment

// \begin{equation} ... \end{equation} etc.: KaTeX parses the content, except for the macros that have to do with the
// numbers of the equations. These may also be in a nested environment like split, but a \\ there belongs to it.
math_environment =
    escape begin begin_group name:math_environment_name end_group &{ return g.isMathEnvironment(name); }
    items:(math_newline / math_item)*
    (
        escape end begin_group end:math_environment_name end_group &{ return end === name; }
      / &{ error("\\begin{" + name + "} is missing its \\end{" + name + "}"); }
    )
    { return g.mathEnvironment(name, items.flat(Infinity)); }

math_environment_name =
    $(identifier "*"?)

math_newline =
    source:$(escape escape "*"? (skip_space begin_optgroup [^\]]* end_optgroup)?)    { return { type: "newline", source }; }

math_item =
    escape "label" !char _ begin_group label:raw_text end_group                     { return { type: "label", label }; }
    / escape ("nonumber" / "notag") !char                                           { return { type: "nonumber" }; }
    / escape "tag" !char _ "*"? _ begin_group tag:raw_text end_group                { return { type: "tag", source: text(), tag }; }
    / b:$(escape begin begin_group math_environment_name end_group)
      items:math_item*
      e:$(escape end begin_group math_environment_name end_group)                   { return [b, items, e]; }
    / begin_group items:math_item* end_group                                        { return ["{", items, "}"]; }
    / $(!(escape end) escape .)
    / c:raw_comment                                                                 { return c ?? ""; }
    / $[^{}\\%]+

// a group may hold text with its own math, as in \text{for all $x$}
math_group_primitive =
    math_primitive
    / math_shift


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

escape                      = "\\"                              { return undefined; }       // catcode 0
begin_group                 = "{"                               { return undefined; }       // catcode 1
end_group                   = "}"                               { return undefined; }       // catcode 2
math_shift      "math"      = "$"                               { return undefined; }       // catcode 3
alignment_tab               = "&"                               { return undefined; }       // catcode 4

macro_parameter "parameter" = "#"                               { return undefined; }       // catcode 6
superscript                 = "^"                               { return undefined; }       // catcode 7
subscript                   = "_"                               { return undefined; }       // catcode 8
ignore                      = "\0"                              { return undefined; }       // catcode 9

EOF             "EOF"       = !. / escape endinput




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
// but only with an end of line or a comment: a blank right before the end is a space, since Generator.expand()
// turns the trailing blanks and end of line of an expansion in horizontal mode into one blank
trailing_space              = sp* (nl / comment) skip_all_space EOF

// a space token that is output, and the blanks that are skipped after it; but nothing at a paragraph break,
// before \\ and \unskip, which remove the space before them, at the end of a cell of a table (before &), and at
// the end of the paragraph or document.
// In vertical mode, TeX ignores spaces, and so does a cell of a table at its beginning: there is no output.
space           "spaces"    = !trailing_space
                              space_token
                              skip_space
                              !(
                                  par_token
                                / linebreak_core
                                / unskip_macro_core
                                / alignment_tab
                                / end_doc
                                / escape (is_vmode / is_vmode_env)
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
                                  escape _ '*'? _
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
// the end of a table unskips, too: no space at the end of its last cell
unskip_macro                = _ unskip_macro_core
unskip_macro_core           = ((begin_group / end_group) skipped*)*   // walk through any spaces and braces
                              escape (("put" / "unskip" / "tabularnewline") !char / end &{ return g.inCell(); })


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

utf8_char   "utf8 char"     = !(sp / nl / escape / begin_group / end_group / math_shift / alignment_tab / macro_parameter /
                                superscript / subscript / ignore / comment / begin_optgroup / end_optgroup /* primitive */)
                               u:.                              { return g.character(u); }  // catcode 12 (other)

hyphen      "hyphen"        = "-"                               { return g.hyphen(); }

ligature    "ligature"      = l:("ffi" / "ffl" / "ff" / "fi" / "fl" / "---" / "--"
                                / "``" / "''" / "!´" / "?´" / "<<" / ">>")
                                                                { return g.ligature(l); }

ctrl_sym    "control symbol"= escape c:[$%#&{}_\-,/@]           { return g.controlSymbol(c); }


// returns a unicode char/string
symbol      "symbol macro"  = escape name:identifier &{ return g.hasSymbol(name); } _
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
