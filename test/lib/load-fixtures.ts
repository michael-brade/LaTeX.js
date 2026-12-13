import fs from 'node:fs';

/** a position in a file, both 1-based */
export interface Position {
    line: number;
    column: number;
}

export interface Fixture {
    id: number;
    attrs: Set<string>;
    header: string;
    source: string;
    result: string;
    /** the file the fixture is in */
    file: string;
    /**
     * the position in the file of the fixture's header, or, given an offset in source, of that offset
     * (lines end with \r\n, \n or \r, like in editors)
     */
    position(sourceOffset?: number): Position;
}

export interface Fixtures {
    file: string;
    fixtures: Fixture[];
}


// the position of offset in input
function positionIn(input: string, offset: number): Position {
    const lines = input.slice(0, offset).split(/\r\n|\n|\r/);
    return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}


function parse(input: string, separator: string, file: string): Fixture[]
{
    // escape separator
    separator = separator.replace(/[.?*+^$[\]\\(){}|-]/g, "\\$&");
    // add OS-specific EOLs
    const nl = String.raw`(?:\r\n|\n|\r)`;
    const separatorRegex = new RegExp(
        String.raw`(?:^|${nl})(?:${separator}(?:$|${nl})(?!${separator})|${separator}(?=$|${nl}))`, 'g'
    );

    // split the input at the separators, keeping the offset of each section in the input
    const sections: string[] = [];
    const offsets: number[] = [];
    let offset = 0;

    for (const match of input.matchAll(separatorRegex)) {
        sections.push(input.slice(offset, match.index));
        offsets.push(offset);
        offset = match.index + match[0].length;
    }
    sections.push(input.slice(offset));
    offsets.push(offset);

    const result: Fixture[] = [];

    let fid = 1;

    // assemble fixtures: each fixture consists of three sections: header, source, and result
    for (let start = 0; start < sections.length; start += 3) {
        const sourceSection = sections[start + 1];
        const resultSection = sections[start + 2];

        if (sourceSection === undefined || resultSection === undefined)
            break;

        const headerSection = sections[start].trimStart();
        const headerOffset = offsets[start] + sections[start].length - headerSection.length;
        const sourceOffset = offsets[start + 1];

        let headers = headerSection.trim().split(new RegExp(nl));
        let attrs: Set<string> = new Set;
        let title;

        if (headers.length == 1)
            title = headers[0].trim();
        else {
            for (let char of headers[0])
                attrs.add(char);
            title = headers[1].trim();
        }

        const fixture: Fixture = {
            id: fid++,
            attrs: attrs,
            header: title,
            source: sourceSection,
            result: resultSection,
            file,
            position: (offset?: number) => positionIn(input, offset === undefined ? headerOffset : sourceOffset + offset)
        };

        result.push(fixture);
    }


    return result;
};

/**
 * Read a file with fixtures.
 * @param path         the path to the file with fixtures
 * @param separator    fixture separator (default is '.')
 * @return a ParseResult object
 */
export const load = (path: string, separator: string = '.'): Fixtures => {
    const stat = fs.statSync(path);

    if (stat.isFile()) {
        const input = fs.readFileSync(path, 'utf8');
        const result: Fixture[] = parse(input, separator, path);

        return {
            file: path,
            fixtures: result
        };
    }

    // silently ignore other entries (symlinks, directories, and so on)
    return {
        file: path,
        fixtures: []
    };
};
