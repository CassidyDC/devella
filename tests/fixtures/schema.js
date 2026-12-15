/**
 * JSON Schema Validation
 * @file Validate documents against the JSON Schema keywords that Configra's published schemas use.
 *
 * The validator supports only those keywords, so the tests need no dependency. It refuses a schema that uses
 * any other keyword, so a schema that gains one fails the tests instead of passing unchecked.
 */

import { isDeepStrictEqual } from "node:util";

/** Keywords that describe a schema without constraining a value. */
const annotations = new Set(["$schema", "$id", "title", "description"]);

/** Keywords whose value is one schema. */
const schemaKeywords = new Set(["additionalProperties", "items"]);

/** Keywords whose value maps names to schemas. */
const schemaMapKeywords = new Set(["properties", "patternProperties"]);

/** Keywords whose value is a list of schemas. */
const schemaListKeywords = new Set(["anyOf"]);

/** Keywords that constrain a value directly. */
const valueKeywords = new Set(["type", "enum", "const", "required", "minimum", "maximum", "pattern"]);

/**
 * Name a value's JSON type.
 *
 * @param {*} value JSON value.
 * @returns {string} `null`, `array`, `integer`, `number`, `string`, `boolean`, or `object`.
 */
function jsonType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

/**
 * Refuse a schema that uses a keyword this validator doesn't implement, anywhere inside it.
 *
 * @param {*} schema JSON Schema, or a boolean schema.
 * @param {string} [pointer="#"] Where the schema sits, for the error message.
 * @returns {void}
 * @throws {Error} If the schema uses an unsupported keyword.
 */
export function assertSupported(schema, pointer = "#") {
  if (typeof schema === "boolean") return;

  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    throw new Error(`The schema at ${pointer} isn't an object or a boolean.`);
  }

  for (const [keyword, value] of Object.entries(schema)) {
    const here = `${pointer}/${keyword}`;

    if (annotations.has(keyword) || valueKeywords.has(keyword)) continue;

    if (schemaKeywords.has(keyword)) assertSupported(value, here);
    else if (schemaMapKeywords.has(keyword)) {
      for (const [name, child] of Object.entries(value)) assertSupported(child, `${here}/${name}`);
    } else if (schemaListKeywords.has(keyword)) {
      for (const [index, child] of value.entries()) assertSupported(child, `${here}/${index}`);
    } else
      throw new Error(
        `The schema keyword ${JSON.stringify(keyword)} at ${here} isn't supported by the test validator.`,
      );
  }
}

/**
 * Validate a value against a schema.
 *
 * @param {*} schema JSON Schema, or a boolean schema.
 * @param {*} value JSON value to check.
 * @param {string} [pointer=""] JSON Pointer of the value, for the messages.
 * @returns {string[]} One message for each violation, empty when the value is valid.
 */
export function validate(schema, value, pointer = "") {
  if (schema === true) return [];

  const where = pointer || "the document";

  if (schema === false) return [`${where} isn't allowed.`];

  const errors = [];
  const type = jsonType(value);

  if (schema.type !== undefined) {
    const allowed = [schema.type].flat();

    if (!allowed.includes(type) && !(type === "integer" && allowed.includes("number"))) {
      return [`${where} is ${type}, not ${allowed.join(" or ")}.`];
    }
  }

  if (schema.enum && !schema.enum.some((entry) => isDeepStrictEqual(entry, value))) {
    errors.push(`${where} is ${JSON.stringify(value)}, which isn't one of ${JSON.stringify(schema.enum)}.`);
  }

  if (Object.hasOwn(schema, "const") && !isDeepStrictEqual(schema.const, value)) {
    errors.push(`${where} is ${JSON.stringify(value)}, not ${JSON.stringify(schema.const)}.`);
  }

  if (schema.anyOf && !schema.anyOf.some((option) => validate(option, value, pointer).length === 0)) {
    errors.push(`${where} matches none of the schema's alternatives.`);
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${where} is below ${schema.minimum}.`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${where} is above ${schema.maximum}.`);
  }

  if (typeof value === "string" && schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) {
    errors.push(`${where} doesn't match ${schema.pattern}.`);
  }

  if (type === "array" && schema.items !== undefined) {
    for (const [index, item] of value.entries()) errors.push(...validate(schema.items, item, `${pointer}/${index}`));
  }

  if (type === "object") {
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(value, name)) errors.push(`${where} lacks ${JSON.stringify(name)}.`);
    }

    for (const [name, item] of Object.entries(value)) {
      const here = `${pointer}/${name}`;
      const patterns = Object.entries(schema.patternProperties ?? {}).filter(([pattern]) =>
        new RegExp(pattern, "u").test(name),
      );
      const known = Object.hasOwn(schema.properties ?? {}, name);

      if (known) errors.push(...validate(schema.properties[name], item, here));

      for (const [, child] of patterns) errors.push(...validate(child, item, here));

      if (!known && !patterns.length && schema.additionalProperties !== undefined) {
        errors.push(...validate(schema.additionalProperties, item, here));
      }
    }
  }

  return errors;
}
