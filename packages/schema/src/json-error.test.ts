import { describe, expect, it } from "vitest";
import { lineAndColumn, locateJsonError } from "./json-error.ts";

describe("locateJsonError", () => {
  it("finds nothing wrong with valid JSON", () => {
    for (const text of [
      "{}",
      "[]",
      ' { "a" : [ 1 , -2.5e3 , true , false , null , "x\\n\\u00e9" ] } ',
      '"just a string"',
      "0",
      '{"nested":{"deep":[[],{}]}}',
    ]) {
      expect(() => JSON.parse(text)).not.toThrow();
      expect(locateJsonError(text), text).toBe(-1);
    }
  });

  it("points at the first character that cannot be right", () => {
    const cases: Array<[text: string, fault: string]> = [
      ['{"title": nope}', "nope}"],
      ["{'title': 1}", "'title': 1}"],
      ['{"a": 1,}', "}"],
      ['[1, 2,]', "]"],
      ['{"a" 1}', "1}"],
      ['{"a": 1 "b": 2}', '"b": 2}'],
      ['{"a": 01}', "1}"],
      ['{"a": "line\nbreak"}', '\nbreak"}'],
      ['{"a": "bad \\x escape"}', '\\x escape"}'],
      ["{} extra", "extra"],
      ['{\n  "title": "Lisbon",\n  "days": [oops]\n}', "oops]\n}"],
    ];
    for (const [text, fault] of cases) {
      expect(() => JSON.parse(text), text).toThrow();
      expect(text.slice(locateJsonError(text)), text).toBe(fault);
    }
  });

  it("points at the end when the text stops early", () => {
    for (const text of ['{"title":"Lisbon",', '{"a": [1, 2', '{"a": "unclosed', "", "   "]) {
      expect(locateJsonError(text), JSON.stringify(text)).toBe(text.length);
    }
  });
});

describe("lineAndColumn", () => {
  it("counts lines and columns from 1", () => {
    const text = '{\n  "days": [oops]\n}';
    expect(lineAndColumn(text, 0)).toEqual({ line: 1, column: 1 });
    expect(lineAndColumn(text, text.indexOf("oops"))).toEqual({ line: 2, column: 12 });
    expect(lineAndColumn(text, text.length)).toEqual({ line: 3, column: 2 });
  });
});
