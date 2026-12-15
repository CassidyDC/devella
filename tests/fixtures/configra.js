/**
 * Configra Test Fixtures
 * @file Answer the tooling stage's Configra runs with documents captured from a real Configra.
 *
 * `scripts/capture-fixtures.js` records the documents under `tests/fixtures/configra/` inside the VM script,
 * with the Configra commit they came from in `source.json`. No test runs Configra itself.
 */

import { readFileSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { parseJson } from "../../src/system/json.js";
import { commandRunner } from "./project.js";

const directory = new URL("./configra/", import.meta.url);

/** A Configra that the fake runner stands in for. */
export const fakeConfigra = Object.freeze({ entry: "/opt/configra/dist/cli/index.js", version: "0.1.0" });

/**
 * Read a captured document.
 *
 * @param {string} name Fixture name without `.json`, such as `init-site` or `schemas/output.v1`.
 * @returns {object} A fresh copy of the document.
 */
export function readFixture(name) {
  return JSON.parse(readFileSync(new URL(`${name}.json`, directory), "utf8"));
}

/**
 * List the captured result documents, which are every fixture except the version document and the source note.
 *
 * @returns {string[]} Fixture names without `.json`.
 */
export function resultFixtures() {
  return readdirSync(directory)
    .filter((file) => file.endsWith(".json") && !["version.json", "source.json"].includes(file))
    .map((file) => file.slice(0, -".json".length));
}

/**
 * Check whether a recorded call is a Configra run.
 *
 * @param {string} command Executable name.
 * @param {string[]} args Arguments for the executable.
 * @returns {boolean} Whether the call runs the fake Configra with Node.js.
 */
export const isConfigraRun = (command, args) => command === process.execPath && args[0] === fakeConfigra.entry;

/**
 * Create a subprocess stub that answers Configra runs from a queue and records each run.
 * A response is a fixture name, a document, or a function that receives the run and returns either. A document's
 * own `exitCode` is the run's exit code, as it is for a real Configra.
 *
 * @param {Array<string|object|Function>} responses One response for each expected run, in order.
 * @param {(command: string, args: string[], options: object) => object} [other] Handler for every other command.
 * @returns {{calls: object[], runs: object[], runCommand: Function}} Every recorded call, the Configra runs with their arguments and selections, and the runner.
 */
export function configraRunner(responses, other = () => ({})) {
  const queue = [...responses];
  const runs = [];

  const { calls, runCommand } = commandRunner(async (command, args, options) => {
    if (!isConfigraRun(command, args)) return other(command, args, options);

    const configraArgs = args.slice(1);
    const fileIndex = configraArgs.indexOf("--config");
    const file = fileIndex === -1 ? null : configraArgs[fileIndex + 1];
    // The stage deletes its selections file after the run, so read it now.
    const text = file === null ? null : await readFile(file, "utf8");

    const run = {
      args: configraArgs,
      cwd: options.cwd,
      output: options.output,
      file,
      text,
      // Configra reads a selections file with a byte-order mark, as this does.
      selections: text && parseJson(text),
    };

    runs.push(run);

    if (!queue.length) throw new Error(`Unexpected Configra run: ${configraArgs.join(" ")}`);

    let response = queue.shift();

    if (typeof response === "function") response = await response(run);

    if (typeof response === "string") response = readFixture(response);

    // A raw result stands in for output that isn't a Configra document.
    if (Object.hasOwn(response, "stdout")) return response;

    return { stdout: JSON.stringify(response), exitCode: response.exitCode ?? 0 };
  });

  return { calls, runs, runCommand };
}
