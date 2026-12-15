/**
 * Configra Integration
 * @file Find the installed Configra, run its CLI with JSON output, and read the documents it prints.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { CancelledError } from "../../cli/wizard.js";

const require = createRequire(import.meta.url);

/** The version of Configra's JSON documents that this code reads. */
export const documentVersion = 1;

/** Configra's saved selections, relative to the directory it set up. */
export const selectionsPath = ".configra/config.json";

/** The programs Configra reports a minimum version for, with the name each is shown under. */
export const minimumNames = Object.freeze({
  node: "Node.js",
  npm: "npm",
  php: "PHP",
  composer: "Composer",
  git: "Git",
});

/**
 * Represent a tooling setup that didn't finish, which never undoes the WordPress site.
 *
 * @extends Error
 */
export class ToolingError extends Error {
  /**
   * Create a tooling error.
   *
   * @param {string} message What went wrong and what to do next.
   * @param {{kind?: "conflicts"|"dependencies"|"hooks"|"failed", cause?: Error}} [options={}] Which kind of failure this is, and its cause.
   */
  constructor(message, { kind = "failed", cause } = {}) {
    super(message, { cause });
    this.name = "ToolingError";
    this.kind = kind;
  }
}

/**
 * @typedef {object} Configra The installed Configra.
 * @property {string} entry Absolute path of its CLI entry file.
 * @property {string} version Its release.
 */

/**
 * Find the installed Configra through its `package.json` and `bin` entry.
 * Its `exports` map resolves only `package.json` and the schemas, so nothing under its `dist/` is imported.
 *
 * @returns {Configra|null} The CLI's entry file and release, or null when Configra isn't installed.
 */
export function findConfigra() {
  let manifestPath;

  try {
    manifestPath = require.resolve("@cassidydc/configra/package.json");
  } catch (error) {
    if (error?.code === "MODULE_NOT_FOUND" || error?.code === "ERR_PACKAGE_PATH_NOT_EXPORTED") return null;

    throw error;
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const bin = typeof manifest.bin === "string" ? manifest.bin : (manifest.bin?.configra ?? null);

  if (typeof bin !== "string") return null;

  return { entry: path.resolve(path.dirname(manifestPath), bin), version: String(manifest.version) };
}

/**
 * Run Configra and parse the one JSON document it prints.
 * Its standard error carries npm and Composer progress, which is shown as it arrives.
 *
 * @param {{configra: Configra, runCommand: Function}} context The installed Configra and the subprocess runner.
 * @param {string[]} args Arguments for Configra, including `--json`.
 * @param {string} cwd Working directory.
 * @returns {Promise<{document: object, exitCode: number}>} The parsed document and Configra's exit code.
 * @throws {ToolingError} If the output isn't one JSON object.
 * @throws {CancelledError} If the run was interrupted.
 */
async function runForDocument({ configra, runCommand }, args, cwd) {
  const result = await runCommand(process.execPath, [configra.entry, ...args], {
    cwd,
    output: "json",
    allowFailure: true,
  });

  // Configra exits with 130 when it is interrupted.
  if (result.exitCode === 130) throw new CancelledError(130);

  let document;

  try {
    document = JSON.parse(result.stdout);
  } catch {
    document = null;
  }

  if (!document || typeof document !== "object" || Array.isArray(document)) {
    const detail = (result.stderr || result.stdout).trim();

    throw new ToolingError(
      `Configra didn't print the JSON document Devella reads (exit code ${result.exitCode}).${detail ? ` ${detail}` : ""}`,
    );
  }

  return { document, exitCode: result.exitCode };
}

/**
 * Run an `init` or `update` and read its result document.
 *
 * @param {{configra: Configra, runCommand: Function}} context The installed Configra and the subprocess runner.
 * @param {string[]} args Arguments for Configra, including `--json`.
 * @param {string} cwd Working directory.
 * @returns {Promise<{document: object, exitCode: number}>} The result document and Configra's exit code.
 * @throws {ToolingError} If the output isn't a version 1 result document.
 * @throws {CancelledError} If the run was interrupted.
 */
export async function runConfigra(context, args, cwd) {
  const { document, exitCode } = await runForDocument(context, args, cwd);

  if (document.version !== documentVersion) {
    throw new ToolingError(
      `Configra's result has version ${JSON.stringify(document.version)}, and this Devella release reads version ${documentVersion}. Upgrade Devella, or run Configra directly.`,
    );
  }

  for (const list of ["diagnostics", "conflicts"]) {
    if (!Array.isArray(document[list])) {
      throw new ToolingError(`Configra's result has no ${list} list, so Devella can't read what happened.`);
    }
  }

  return { document, exitCode };
}

/**
 * Read Configra's version document, which names the lowest version of each program its checks support.
 *
 * @param {{configra: Configra, runCommand: Function}} context The installed Configra and the subprocess runner.
 * @param {string} cwd Working directory.
 * @returns {Promise<{version: number, configra: string, minimums: Record<string, string>}>} The version document.
 * @throws {ToolingError} If the document has another version or no minimums.
 */
export async function readVersionDocument(context, cwd) {
  const { document } = await runForDocument(context, ["--version", "--json"], cwd);
  const { minimums } = document;

  const complete =
    !!minimums &&
    typeof minimums === "object" &&
    Object.keys(minimumNames).every((name) => typeof minimums[name] === "string");

  if (document.version !== documentVersion || !complete) {
    throw new ToolingError(
      `The installed Configra reports a version document that this Devella release doesn't read: it needs version ${documentVersion} with the minimum Node.js, npm, PHP, Composer, and Git versions. Upgrade Devella, or turn off development tooling.`,
    );
  }

  return document;
}
