/**
 * Configra Contract Tests
 * @file Verify the captured Configra documents against its published schemas, and how Devella reads them.
 */

import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { CancelledError } from "../../src/cli/wizard.js";
import {
  documentVersion,
  findConfigra,
  minimumNames,
  readVersionDocument,
  runConfigra,
  ToolingError,
} from "../../src/install/integrations/configra.js";
import { configraRunner, fakeConfigra, readFixture, resultFixtures } from "../fixtures/configra.js";
import { assertSupported, validate } from "../fixtures/schema.js";

/**
 * Build the context a Configra run needs, answered by the fake runner.
 *
 * @param {Array<string|object|Function>} responses One response for each expected run.
 * @returns {{configra: object, runCommand: Function, runs: object[]}} The context and the recorded runs.
 */
function runContext(responses) {
  const { runs, runCommand } = configraRunner(responses);

  return { configra: fakeConfigra, runCommand, runs };
}

test("the test validator checks each keyword it supports and refuses a schema with any other", () => {
  const schema = {
    type: "object",
    required: ["version"],
    additionalProperties: false,
    properties: {
      version: { const: 1 },
      status: { enum: ["ok", "error"] },
      width: { type: "integer", minimum: 20, maximum: 400 },
      target: { type: "string", pattern: "^\\d+\\.\\d+$" },
      found: { anyOf: [{ type: "string" }, { type: "null" }] },
      tools: { type: "array", items: { enum: ["prettier", "eslint"] } },
      packages: { type: "object", patternProperties: { "^wp-content/": { type: "object" } } },
    },
  };

  assert.doesNotThrow(() => assertSupported(schema));

  const valid = {
    version: 1,
    status: "ok",
    width: 100,
    target: "8.4",
    found: null,
    tools: ["prettier"],
    packages: { "wp-content/themes/a": {} },
  };

  assert.deepEqual(validate(schema, valid), []);

  for (const [change, pointer] of [
    [{ version: 2 }, "/version"],
    [{ status: "changes" }, "/status"],
    [{ width: 10 }, "/width"],
    [{ width: 401 }, "/width"],
    [{ width: 2.5 }, "/width"],
    [{ target: "8" }, "/target"],
    [{ found: 3 }, "/found"],
    [{ tools: ["prettier", "phpcs"] }, "/tools/1"],
    [{ tools: "prettier" }, "/tools"],
    [{ packages: { "wp-content/themes/a": [] } }, "/packages/wp-content/themes/a"],
    [{ extra: true }, "/extra"],
  ]) {
    const errors = validate(schema, { ...valid, ...change });

    assert.equal(errors.length, 1, JSON.stringify(change));
    assert.ok(errors[0].startsWith(pointer), errors[0]);
  }

  assert.match(validate(schema, { status: "ok" })[0], /lacks "version"/);
  assert.match(validate(schema, [])[0], /is array, not object/);

  // A keyword the validator doesn't implement would pass unchecked, so it's refused wherever it sits.
  for (const unsupported of [
    { oneOf: [] },
    { properties: { a: { $ref: "#/definitions/a" } } },
    { items: { format: "uri" } },
    { anyOf: [{ minLength: 1 }] },
    { additionalProperties: { uniqueItems: true } },
  ]) {
    assert.throws(() => assertSupported(unsupported), /isn't supported by the test validator/);
  }
});

test("every captured document is valid against the copy of Configra's schema it was captured with", () => {
  const schemas = Object.fromEntries(
    ["config", "output", "version"].map((name) => [name, readFixture(`schemas/${name}.v1`)]),
  );

  for (const schema of Object.values(schemas)) assert.doesNotThrow(() => assertSupported(schema));

  const names = resultFixtures();

  assert.ok(names.length > 0);

  for (const name of names) {
    const document = readFixture(name);

    assert.deepEqual(validate(schemas.output, document), [], name);
    assert.equal(document.version, documentVersion, name);
    assert.deepEqual(document.dependencies.python.add, {}, `${name} adds Python packages`);
  }

  // Devella's sites use none of Configra's Python tools, so preflight doesn't compare the minimums for them.
  const unusedMinimums = ["python", "uv"];

  assert.deepEqual(validate(schemas.version, readFixture("version")), []);

  assert.deepEqual(
    Object.keys(readFixture("version").minimums).sort(),
    [...Object.keys(minimumNames), ...unusedMinimums].sort(),
  );

  // The capture notes the Configra commit and the command behind each document, so none is written by hand.
  const source = readFixture("source");

  assert.match(source.commit, /^[0-9a-f]{40}$/);
  assert.equal(source.configra, readFixture("version").configra);
  assert.deepEqual(Object.keys(source.commands).sort(), [...names, "version"].sort());

  for (const name of names) {
    const document = readFixture(name);

    assert.equal(document.exitCode, source.commands[name].exitCode, name);
    assert.equal(document.configra, source.configra, name);
    // Every run passes the flags the tooling stage passes.
    assert.ok(source.commands[name].args.includes("--json"), name);
    assert.ok(source.commands[name].args.includes("--install"), name);
  }
});

test("Configra is found through its manifest, or reported as missing", () => {
  const found = findConfigra();

  // Until the dependency is declared, Configra is installed only beside the packed Devella in the VM script.
  if (found === null) return;

  assert.ok(path.isAbsolute(found.entry));
  assert.match(found.version, /^\d+\.\d+\.\d+/);
});

test("a run is Node.js with Configra's entry file, and its document is read from standard output", async () => {
  const context = runContext(["init-site"]);
  const cwd = process.cwd();
  const { document, exitCode } = await runConfigra(context, ["init", "--cwd", cwd, "--json"], cwd);

  assert.equal(exitCode, 0);
  assert.deepEqual(document, readFixture("init-site"));
  assert.deepEqual(context.runs[0].args, ["init", "--cwd", cwd, "--json"]);
  assert.equal(context.runs[0].cwd, cwd);
  assert.equal(context.runs[0].output, "json");
});

test("a result that isn't a version 1 document with its lists is a tooling failure", async () => {
  const cwd = process.cwd();
  const valid = readFixture("init-site");

  for (const [response, pattern] of [
    [
      { stdout: "", stderr: "Cannot find module", exitCode: 1 },
      /didn't print the JSON document.*exit code 1.*Cannot find module/,
    ],
    [{ stdout: "[]", stderr: "", exitCode: 0 }, /didn't print the JSON document/],
    [
      { stdout: `${JSON.stringify(valid)}\n${JSON.stringify(valid)}`, stderr: "", exitCode: 0 },
      /didn't print the JSON document/,
    ],
    [{ ...valid, version: 2 }, /has version 2, and this Devella release reads version 1/],
    [{ ...valid, diagnostics: undefined }, /no diagnostics list/],
    [{ ...valid, conflicts: {} }, /no conflicts list/],
  ]) {
    await assert.rejects(runConfigra(runContext([response]), ["update", "--json"], cwd), (error) => {
      assert.ok(error instanceof ToolingError);
      assert.equal(error.kind, "failed");
      assert.match(error.message, pattern);
      return true;
    });
  }

  await assert.rejects(
    runConfigra(runContext([{ stdout: "", stderr: "", exitCode: 130 }]), ["update", "--json"], cwd),
    (error) => error instanceof CancelledError && error.exitCode === 130,
  );
});

test("the version document is read with `--version --json` and rejected without version 1 or complete minimums", async () => {
  const cwd = process.cwd();
  const version = readFixture("version");
  const context = runContext(["version"]);

  assert.deepEqual(await readVersionDocument(context, cwd), version);
  assert.deepEqual(context.runs[0].args, ["--version", "--json"]);

  for (const document of [
    { ...version, version: 2 },
    { ...version, minimums: undefined },
    { ...version, minimums: { ...version.minimums, npm: undefined } },
    { ...version, minimums: { ...version.minimums, git: 2 } },
    { version: 1, configra: "0.0.9" },
  ]) {
    await assert.rejects(readVersionDocument(runContext([document]), cwd), (error) => {
      assert.ok(error instanceof ToolingError);
      assert.match(error.message, /version document that this Devella release doesn't read/);
      return true;
    });
  }
});
