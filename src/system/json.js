/**
 * JSON Formatting
 * @file Read JSON files the way npm, Composer, and Configra do, and write them in the layout they already use.
 */

/** The byte-order mark some Windows editors write at the start of a UTF-8 file. */
export const byteOrderMark = "\uFEFF";

/**
 * @typedef {object} JsonStyle How an existing JSON file is laid out.
 * @property {string} indent Indentation of one level, such as a tab or two spaces.
 * @property {"\n"|"\r\n"} eol Line ending.
 * @property {boolean} finalNewline Whether the file ends with a line ending.
 * @property {boolean} byteOrderMark Whether the file starts with a byte-order mark.
 */

/** The layout Devella uses for a JSON file it creates. */
export const defaultJsonStyle = Object.freeze({ indent: "  ", eol: "\n", finalNewline: true, byteOrderMark: false });

/**
 * Remove a leading byte-order mark.
 *
 * @param {string} text File contents.
 * @returns {string} Contents without the mark.
 */
const withoutByteOrderMark = (text) => (text.startsWith(byteOrderMark) ? text.slice(byteOrderMark.length) : text);

/**
 * Parse JSON text, skipping a leading byte-order mark.
 *
 * @param {string} text File contents.
 * @returns {*} Parsed value.
 * @throws {SyntaxError} If the text isn't valid JSON, as `JSON.parse` throws.
 */
export function parseJson(text) {
  return JSON.parse(withoutByteOrderMark(text));
}

/**
 * Detect the indentation, line endings, and byte-order mark of existing JSON text.
 * The first indented line gives the indentation, so a file Prettier formatted with tabs keeps its tabs.
 *
 * @param {string|null} text Existing file contents, or null for a new file.
 * @returns {JsonStyle} The file's layout, or Devella's default for a new or single-line file.
 */
export function detectJsonStyle(text) {
  if (text === null || text === undefined) return defaultJsonStyle;

  const body = withoutByteOrderMark(text);
  const indent = body.match(/^[{[][^\n]*\r?\n([ \t]+)\S/)?.[1] ?? defaultJsonStyle.indent;

  return {
    indent,
    eol: body.includes("\r\n") ? "\r\n" : "\n",
    finalNewline: /\n$/.test(body),
    byteOrderMark: body !== text,
  };
}

/**
 * Serialize a value as JSON in a given layout.
 *
 * @param {*} value JSON-compatible value.
 * @param {JsonStyle} [style=defaultJsonStyle] Layout to use.
 * @returns {string} JSON text.
 */
export function stringifyJson(value, style = defaultJsonStyle) {
  const text = JSON.stringify(value, null, style.indent) + (style.finalNewline ? "\n" : "");
  const lines = style.eol === "\r\n" ? text.replaceAll("\n", "\r\n") : text;

  return style.byteOrderMark ? byteOrderMark + lines : lines;
}
