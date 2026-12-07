/**
 * JSON Formatting
 * @file Serialize JSON files in the indentation and line endings they already use.
 */

/**
 * @typedef {object} JsonStyle How an existing JSON file is laid out.
 * @property {string} indent Indentation of one level, such as a tab or two spaces.
 * @property {"\n"|"\r\n"} eol Line ending.
 * @property {boolean} finalNewline Whether the file ends with a line ending.
 */

/** The layout Devella uses for a JSON file it creates. */
export const defaultJsonStyle = Object.freeze({ indent: "  ", eol: "\n", finalNewline: true });

/**
 * Detect the indentation and line endings of existing JSON text.
 * The first indented line gives the indentation, so a file Prettier formatted with tabs keeps its tabs.
 *
 * @param {string|null} text Existing file contents, or null for a new file.
 * @returns {JsonStyle} The file's layout, or Devella's default for a new or single-line file.
 */
export function detectJsonStyle(text) {
  if (text === null || text === undefined) return defaultJsonStyle;
  const indent = text.match(/^[{[][^\n]*\r?\n([ \t]+)\S/)?.[1] ?? defaultJsonStyle.indent;
  return { indent, eol: text.includes("\r\n") ? "\r\n" : "\n", finalNewline: /\n$/.test(text) };
}

/**
 * Serialize a value as JSON in a given layout.
 *
 * @param {*} value JSON-compatible value.
 * @param {JsonStyle} [style=defaultJsonStyle] Indentation and line endings to use.
 * @returns {string} JSON text.
 */
export function stringifyJson(value, style = defaultJsonStyle) {
  const text = JSON.stringify(value, null, style.indent) + (style.finalNewline ? "\n" : "");
  return style.eol === "\r\n" ? text.replaceAll("\n", "\r\n") : text;
}
