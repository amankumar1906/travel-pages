/**
 * Finds where text stops being JSON.
 *
 * `JSON.parse` says that text is invalid, but browsers disagree on whether
 * they say where, and some say nothing at all. This scanner walks the same
 * grammar and returns the offset of the first character that cannot be right,
 * so the paste form can put the cursor on it in every browser.
 */

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const LITERALS = ["true", "false", "null"];
const SIMPLE_ESCAPES = '"\\/bfnrt';

/** Offset of the first fault, or -1 when the text is valid JSON. */
export function locateJsonError(text: string): number {
  let at = 0;

  const fail = (): never => {
    throw new RangeError("invalid JSON");
  };

  const skipSpace = () => {
    while (at < text.length && " \t\n\r".includes(text[at])) at += 1;
  };

  function string(): void {
    at += 1;
    for (;;) {
      const char = text[at];
      if (char === undefined || char < " ") fail();
      if (char === '"') {
        at += 1;
        return;
      }
      if (char !== "\\") {
        at += 1;
        continue;
      }
      const next = text[at + 1];
      if (next === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(at + 2, at + 6))) at += 6;
      else if (next !== undefined && SIMPLE_ESCAPES.includes(next)) at += 2;
      else fail();
    }
  }

  function number(): void {
    NUMBER.lastIndex = at;
    const match = NUMBER.exec(text);
    if (!match) fail();
    at += match![0].length;
  }

  function array(): void {
    at += 1;
    skipSpace();
    if (text[at] === "]") {
      at += 1;
      return;
    }
    for (;;) {
      value();
      skipSpace();
      if (text[at] === ",") at += 1;
      else if (text[at] === "]") {
        at += 1;
        return;
      } else fail();
    }
  }

  function object(): void {
    at += 1;
    skipSpace();
    if (text[at] === "}") {
      at += 1;
      return;
    }
    for (;;) {
      skipSpace();
      if (text[at] !== '"') fail();
      string();
      skipSpace();
      if (text[at] !== ":") fail();
      at += 1;
      value();
      skipSpace();
      if (text[at] === ",") at += 1;
      else if (text[at] === "}") {
        at += 1;
        return;
      } else fail();
    }
  }

  function value(): void {
    skipSpace();
    const char = text[at];
    if (char === "{") return object();
    if (char === "[") return array();
    if (char === '"') return string();
    if (char === "-" || (char >= "0" && char <= "9")) return number();
    const literal = LITERALS.find((word) => text.startsWith(word, at));
    if (!literal) fail();
    at += literal!.length;
  }

  try {
    value();
    skipSpace();
    if (at < text.length) fail();
    return -1;
  } catch (error) {
    if (error instanceof RangeError) return Math.min(at, text.length);
    throw error;
  }
}

/** "line 3, column 12" for an offset into text. Both count from 1. */
export function lineAndColumn(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  const column = offset - (before.lastIndexOf("\n") + 1) + 1;
  return { line, column };
}
