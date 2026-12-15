// The input of the parser (src/parser/input.ts) isn't part of the library, so unlike the other tests, this one imports
// it from src/, and needs no build.
import { describe, test, expect } from 'vitest';

import { EditableString } from '../src/parser/input.ts';


// a pseudo-random number generator: int(n) is in [0, n); with the seed, a failure can be repeated
function random(seed: number) {
    return (n: number) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor(seed / 4294967296 * n);
    };
}

// random text, with a surrogate pair and lone surrogates
const chars = ['a', 'b', '\\', ' ', '\n', '😀', '\uD83D', '\uDE00'];

function text(int: (n: number) => number, max: number) {
    let s = '';
    for (let n = int(max + 1); n > 0; --n)
        s += chars[int(chars.length)];
    return s;
}

// fails if the EditableString doesn't give the result of the string; the message tells the call
function check(call: () => string, actual: unknown, expected: unknown) {
    if (!Object.is(actual, expected))
        expect(actual, call()).toBe(expected);
}


describe('EditableString', () => {

    test.each([1, 2, 3])('changes and reads anywhere are like those of a string (seed %i)', seed => {
        const int = random(seed);

        // a position: mostly in the string, sometimes at one of its ends or outside of it
        const pos = (length: number) => {
            const r = int(20);
            return r < 16 ? int(length + 1) : r === 16 ? -1 - int(3) : r === 17 ? length + int(3) : r === 18 ? 0 : length;
        };

        for (let round = 0; round < 500; ++round) {
            let s = int(4) === 0 ? '' : text(int, 40);
            const e = new EditableString(s);

            for (let step = 0; step < 200; ++step) {
                const p = pos(s.length), q = pos(s.length), n = int(12) - 2;
                const at = `round ${round}, step ${step}: `;

                switch (int(10)) {
                    case 0: {
                        const start = int(s.length + 1);
                        const end = start + int(Math.min(s.length - start, 12) + 1);
                        const t = int(5) === 0 ? '' : text(int, 15);
                        e.splice(start, end, t);
                        s = s.slice(0, start) + t + s.slice(end);
                        check(() => at + `length after splice(${start}, ${end}, ${JSON.stringify(t)})`, e.length, s.length);
                        break;
                    }
                    case 1: check(() => at + `charCodeAt(${p})`, e.charCodeAt(p), s.charCodeAt(p)); break;
                    case 2: check(() => at + `charAt(${p})`, e.charAt(p), s.charAt(p)); break;
                    case 3: check(() => at + `codePointAt(${p})`, e.codePointAt(p), s.codePointAt(p)); break;
                    case 4:
                        check(() => at + `substr(${p}, ${n})`, e.substr(p, n), s.substr(p, n));
                        check(() => at + `substr(${p})`, e.substr(p), s.substr(p));
                        break;
                    case 5: case 6:
                        check(() => at + `substring(${p}, ${q})`, e.substring(p, q), s.substring(p, q));
                        check(() => at + `substring(${p})`, e.substring(p), s.substring(p));
                        break;
                    case 7: case 8:
                        check(() => at + `slice(${p}, ${q})`, e.slice(p, q), s.slice(p, q));
                        check(() => at + `slice(${p})`, e.slice(p), s.slice(p));
                        break;
                    case 9: check(() => at + 'toString()', e.toString(), s); break;
                }
            }
        }
    });

    test.each([1, 2, 3])('reading on and back like the parser, and changing where it reads, is like a string (seed %i)', seed => {
        const int = random(seed);

        for (let round = 0; round < 100; ++round) {
            let s = text(int, 300);
            const e = new EditableString(s);
            let pos = 0;

            for (let step = 0; step < 3000; ++step) {
                const r = int(100);
                const at = `round ${round}, step ${step}: `;

                if (r < 3) {
                    // an expansion where the parser is: a few characters become a text, which may be short or empty
                    const end = Math.min(pos + int(8), s.length);
                    const t = int(6) === 0 ? '' : text(int, int(2) ? 3 : 25);
                    e.splice(pos, end, t);
                    s = s.slice(0, pos) + t + s.slice(end);
                } else if (r < 75) {
                    check(() => at + `charCodeAt(${pos})`, e.charCodeAt(pos), s.charCodeAt(pos));
                    ++pos;
                } else if (r < 85) {
                    const n = int(10);
                    check(() => at + `substr(${pos}, ${n})`, e.substr(pos, n), s.substr(pos, n));
                } else if (r < 95) {
                    const from = Math.max(0, pos - int(40));
                    check(() => at + `substring(${from}, ${pos})`, e.substring(from, pos), s.substring(from, pos));
                } else {
                    pos = Math.max(0, pos - int(30));       // backtrack
                }

                if (pos > s.length)
                    pos = int(s.length + 1);
            }

            check(() => `round ${round}: toString()`, e.toString(), s);
        }
    });

    test('a surrogate pair in two pieces is one code point', () => {
        const e = new EditableString('a\uD83Dxb');
        e.splice(2, 3, '\uDE00');           // the low surrogate in a piece of its own

        expect(e.toString()).toBe('a😀b');
        expect(e.codePointAt(1)).toBe(0x1F600);
    });
});
