/**
 * JSON Formatting Tests
 * @file Verify that JSON files are read with a byte-order mark and rewritten in their own layout.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { byteOrderMark, defaultJsonStyle, detectJsonStyle, parseJson, stringifyJson } from "../../src/system/json.js";

test("a new or single-line file gets two spaces, LF, and no byte-order mark", () => {
  assert.deepEqual(detectJsonStyle(null), defaultJsonStyle);
  assert.deepEqual(detectJsonStyle('{"a":1}'), { ...defaultJsonStyle, finalNewline: false });
  assert.equal(stringifyJson({ a: 1 }), '{\n  "a": 1\n}\n');
});

test("a byte-order mark is read and kept, along with the file's indentation and line endings", () => {
  const text = `${byteOrderMark}{\r\n\t"a": [\r\n\t\t1\r\n\t]\r\n}\r\n`;
  const style = detectJsonStyle(text);

  assert.deepEqual(parseJson(text), { a: [1] });
  assert.deepEqual(style, { indent: "\t", eol: "\r\n", finalNewline: true, byteOrderMark: true });
  assert.equal(stringifyJson(parseJson(text), style), text);
  assert.throws(() => parseJson(`${byteOrderMark}{`), SyntaxError);
});
