/**
 * Configuration Store
 * @file Read, validate, and safely save resumable installation settings.
 */

import { constants } from "node:fs";
import { copyFile, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { detectJsonStyle, parseJson, stringifyJson } from "../system/json.js";
import { assertProjectPath } from "../system/paths.js";

export const configFilename = "devella-config.json";

/** WordPress settings that are never saved and are asked for on every run. */
export const unsavedKeys = ["adminUsername", "adminPassword", "adminEmail"];

/**
 * Check for a plain JSON object.
 *
 * @param {*} value Candidate value.
 * @returns {boolean} Whether the value is a non-null, non-array object.
 */
const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);

/**
 * Read the saved wizard configuration, returning null when it does not exist.
 *
 * @param {string} rootDir Absolute project directory containing the config file.
 * @returns {Promise<string|null>} Config JSON text, or null when no config exists.
 */
export async function readConfigText(rootDir) {
  const filename = await assertProjectPath(rootDir, configFilename);

  try {
    return await readFile(filename, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Parse and validate the saved wizard configuration object.
 *
 * @param {string} text JSON text read from the config file.
 * @returns {object} Parsed config with object-valued setting sections.
 * @throws {Error} If the JSON or any known section has an invalid shape.
 */
export function parseConfig(text) {
  let config;

  try {
    config = parseJson(text);
  } catch {
    throw new Error(`Cannot read ${configFilename}: invalid JSON. Fix the file or restart the wizard from scratch.`);
  }

  if (!config || typeof config !== "object" || Array.isArray(config))
    throw new Error("Saved configuration must be a JSON object.");

  for (const section of ["ddev", "wordpress", "plugin", "theme", "git", "tooling", "devConfig"]) {
    if (Object.hasOwn(config, section) && !isObject(config[section])) {
      throw new Error(`Saved configuration section ${section} must be an object.`);
    }
  }

  // The applied record is keyed by each tooling target's project-relative path.
  const applied = config.tooling?.applied;

  if (applied !== undefined && (!isObject(applied) || !Object.values(applied).every(isObject))) {
    throw new Error("Saved configuration tooling.applied must map each target path to an object.");
  }

  return config;
}

/**
 * Save raw wizard settings, retaining deferred keys but never the administrator's credentials.
 * The file is committed to the site repository, so the administrator username, password, and email are
 * dropped on every save, including from a file saved before they were left out.
 *
 * @param {string} rootDir Absolute project directory in which to save the config.
 * @param {object} settings Raw settings collected by the wizard.
 * @param {{restart?: boolean}} [options={}] Whether to back up an existing config before replacing it.
 * @returns {Promise<void>} Resolves after the config has been written atomically.
 */
export async function saveConfig(rootDir, settings, { restart = false } = {}) {
  const filename = await assertProjectPath(rootDir, configFilename);
  const config = structuredClone(settings);

  if (config.wordpress) {
    for (const key of unsavedKeys) delete config.wordpress[key];
  }

  const previous = await readConfigText(rootDir);

  if (previous !== null && !restart) {
    if (isDeepStrictEqual(parseConfig(previous), config)) return;
  }

  if (previous !== null && restart) {
    const matches = (await readdir(rootDir))
      .map((name) => name.match(/^devella-config(?:_(\d+))?\.bak$/))
      .filter(Boolean);
    const number = Math.max(-1, ...matches.map((match) => Number(match[1] ?? 0))) + 1;
    const backup = await assertProjectPath(rootDir, `devella-config_${String(number).padStart(3, "0")}.bak`);

    await copyFile(filename, backup, constants.COPYFILE_EXCL);
  }

  await writeConfigFile(rootDir, config, previous);
}

/**
 * Replace the configuration file atomically, in the layout it already has.
 *
 * @param {string} rootDir Absolute project directory.
 * @param {object} config Configuration to write.
 * @param {string|null} previous The file's current text, or null when it doesn't exist.
 * @returns {Promise<void>} Resolves after the file has been replaced.
 */
async function writeConfigFile(rootDir, config, previous) {
  const filename = await assertProjectPath(rootDir, configFilename);
  const temporary = await assertProjectPath(rootDir, `.devella-config-${randomUUID()}.tmp`);

  try {
    // Keep the existing file's indentation and line endings, which the project's Prettier may have set.
    await writeFile(temporary, stringifyJson(config, detectJsonStyle(previous)), { mode: 0o600, flag: "wx" });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Read the tooling settings that earlier tooling runs applied, keyed by each target's project-relative path.
 *
 * @param {string} rootDir Absolute project directory.
 * @returns {Promise<Record<string, object>>} The applied record, empty when nothing was applied yet.
 * @throws {Error} If the saved configuration is invalid.
 */
export async function readAppliedTooling(rootDir) {
  const text = await readConfigText(rootDir);

  return text === null ? {} : (parseConfig(text).tooling?.applied ?? {});
}

/**
 * Record the tooling settings a tooling run applied to one target.
 * The next run compares against the record to tell what changed, and to tell Devella's packages from the
 * user's. This write never creates the numbered backup, and it keeps the record free of arrays, so the
 * project's Prettier and Devella lay the file out the same way.
 *
 * @param {string} rootDir Absolute project directory.
 * @param {string} target The target's project-relative path, such as `.` or `wp-content/plugins/<slug>`.
 * @param {object} record The scope, commit-message mode, and children applied to the target.
 * @returns {Promise<void>} Resolves after the record is saved, or at once when it's unchanged.
 * @throws {Error} If the saved configuration is invalid.
 */
export async function saveAppliedTooling(rootDir, target, record) {
  const previous = await readConfigText(rootDir);
  const config = previous === null ? {} : parseConfig(previous);
  const applied = config.tooling?.applied ?? {};

  if (isDeepStrictEqual(applied[target], record)) return;

  config.tooling = { ...config.tooling, applied: { ...applied, [target]: record } };
  await writeConfigFile(rootDir, config, previous);
}
