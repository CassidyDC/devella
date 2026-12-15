/**
 * Guest Script Helpers
 * @file Load the installed Devella and run the Configra installed beside it, for the scripts that run in a VM guest.
 *
 * `npm run test:vm -- --configra <path>` installs the packed Devella and a Configra tarball in a consumer project
 * inside each guest and names it in `DEVELLA_TEST_CONSUMER`. These helpers work only there: they run Configra for
 * real, which installs npm and Composer packages, so nothing here runs on the development Mac.
 */

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Find the consumer project the VM script prepared.
 *
 * @returns {string} Absolute path of the consumer project.
 * @throws {Error} Outside a guest that the VM script gave Configra to.
 */
export function consumerDirectory() {
  const consumer = process.env.DEVELLA_TEST_CONSUMER;

  if (!consumer) {
    throw new Error(
      "This script runs Configra for real, so it runs only inside `npm run test:vm -- --configra <path>`.",
    );
  }

  return path.resolve(consumer);
}

/**
 * Find the Devella package installed in the consumer project.
 *
 * @returns {string} Absolute path of the installed package.
 */
export function devellaDirectory() {
  return path.join(consumerDirectory(), "node_modules", "devella");
}

/**
 * Import one of Devella's modules from the installed package, the way a user's project loads it.
 *
 * @param {string} relative Module path inside the package, such as `src/install/git.js`.
 * @returns {Promise<object>} The module's exports.
 */
export function loadDevella(relative) {
  return import(pathToFileURL(path.join(devellaDirectory(), relative)).href);
}

/**
 * Find Configra's CLI the way Devella does: from the installed Devella, through Configra's `package.json`.
 *
 * @returns {{entry: string, directory: string, manifest: object}} The CLI's entry file, Configra's directory, and its manifest.
 */
export function findConfigra() {
  const require = createRequire(path.join(devellaDirectory(), "package.json"));
  const manifestPath = require.resolve("@cassidydc/configra/package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const bin = typeof manifest.bin === "string" ? manifest.bin : Object.values(manifest.bin)[0];
  const directory = path.dirname(manifestPath);

  return { entry: path.resolve(directory, bin), directory, manifest };
}

/**
 * Run a command, showing its output, and resolve with its exit code.
 *
 * @param {string} command Executable name.
 * @param {string[]} args Arguments for the executable.
 * @param {{cwd: string, env?: NodeJS.ProcessEnv}} options Working directory and environment.
 * @returns {Promise<number>} Exit code, or 1 when the command couldn't start or was signaled.
 */
export function run(command, args, { cwd, env = process.env }) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: "inherit" });

    child.once("error", () => resolve(1));
    child.once("close", (code) => resolve(code ?? 1));
  });
}

/**
 * Run Configra with `--json` and read the one document it prints. Its progress on stderr is shown as it arrives.
 *
 * @param {string[]} args Arguments for Configra, without `--json`.
 * @param {{cwd: string, env?: NodeJS.ProcessEnv}} options Working directory and environment.
 * @returns {Promise<{exitCode: number, stdout: string, document: object|null}>} Exit code, raw output, and the parsed document, or null when the output isn't JSON.
 */
export function runConfigra(args, { cwd, env = process.env }) {
  const { entry } = findConfigra();

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry, ...args, "--json"], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });

    let stdout = "";

    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.once("error", reject);

    child.once("close", (code) => {
      let document = null;

      try {
        document = JSON.parse(stdout);
      } catch {
        // The caller decides what output that isn't JSON means.
      }

      resolve({ exitCode: code ?? 1, stdout, document });
    });
  });
}
