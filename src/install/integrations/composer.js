/**
 * Composer Setup
 * @file Prepare project Composer settings and dependencies for WordPress.
 */

import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { detectJsonStyle, parseJson, stringifyJson } from "../../system/json.js";
import { assertProjectPath } from "../../system/paths.js";
import { CommandError } from "../../system/process.js";
import { readOptionalFile } from "../filesystem.js";
import { renderComposer } from "../templates/composer.js";
import { selectionsPath } from "./configra.js";

/** Composer's exit code when `composer.lock` is out of date with `composer.json`. */
const outdatedLockExitCode = 4;

/**
 * Parse Composer JSON and validate the object fields managed by the installer.
 *
 * @param {string} text Existing `composer.json` contents.
 * @returns {object} Parsed manifest with object-shaped managed sections.
 * @throws {Error} If the JSON or a managed section has an invalid type.
 */
export function readComposer(text) {
  let composer;

  try {
    composer = parseJson(text);
  } catch {
    throw new Error("composer.json contains invalid JSON. Fix it before installing.");
  }

  if (!composer || typeof composer !== "object" || Array.isArray(composer))
    throw new Error("composer.json must contain an object.");

  for (const key of ["extra", "require", "require-dev", "config"]) {
    if (
      composer[key] !== undefined &&
      (!composer[key] || typeof composer[key] !== "object" || Array.isArray(composer[key]))
    ) {
      throw new Error(`composer.json ${key} must be an object.`);
    }
  }

  const plugins = composer.config?.["allow-plugins"];

  if (
    plugins !== undefined &&
    plugins !== true &&
    plugins !== false &&
    (!plugins || typeof plugins !== "object" || Array.isArray(plugins))
  ) {
    throw new Error("composer.json config.allow-plugins must be an object or boolean.");
  }

  return composer;
}

/**
 * Decide whether the tooling stage can repair an outdated `composer.lock` later in this run.
 * Configra writes `composer.json` before it installs, so a tooling install that didn't finish leaves its PHP
 * tools missing from the lock. Its next `update --install` adds them without changing the locked WordPress.
 *
 * @param {import("../run.js").InstallContext} context Project root, normalized settings, and the installed Configra.
 * @returns {Promise<boolean>} Whether the project has Configra's saved selections and WordPress core in place, tooling is on, and Configra is found.
 */
async function toolingRepairsLock({ rootDir, settings, configra }) {
  if (!settings.tooling.enabled || !configra) return false;

  if ((await readOptionalFile(await assertProjectPath(rootDir, selectionsPath))) === null) return false;

  try {
    return (await stat(path.join(rootDir, settings.wordpress.coreDir, "wp-includes"))).isDirectory();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;

    throw error;
  }
}

/**
 * Merge required WordPress Composer settings and install project dependencies.
 *
 * @param {import("../run.js").InstallContext} context Project root, normalized settings, runner, reporter, and the installed Configra.
 * @returns {Promise<void>} Resolves when Composer has installed WordPress dependencies.
 * @throws {Error} If the manifest is invalid or Composer exits unsuccessfully.
 */
export async function prepareComposer(context) {
  const { rootDir, settings, runCommand, reporter } = context;

  reporter.heading("Preparing Composer and WordPress Core Files");
  const filename = await assertProjectPath(rootDir, "composer.json");
  const previous = await readOptionalFile(filename);
  const composer = readComposer(previous ?? renderComposer(settings.wordpress.coreDir));

  composer.extra = { ...composer.extra, "wordpress-install-dir": settings.wordpress.coreDir };
  const plugins = composer.config?.["allow-plugins"];

  if (plugins === false)
    throw new Error(
      "Composer plugins are explicitly disabled. Allow roots/wordpress-core-installer before installing.",
    );

  composer.config = {
    ...composer.config,
    "allow-plugins": plugins === true ? true : { ...plugins, "roots/wordpress-core-installer": true },
  };

  // Compare content, not text, so a file formatted by the project's own Prettier isn't rewritten.
  if (previous === null || !isDeepStrictEqual(readComposer(previous), composer)) {
    await writeFile(filename, stringifyJson(composer, detectJsonStyle(previous)));
  }

  if (!composer.require?.["roots/wordpress"] && !composer["require-dev"]?.["roots/wordpress"]) {
    await runCommand("composer", ["require", "--dev", "--no-interaction", "roots/wordpress"], { cwd: rootDir });

    return;
  }

  const result = await runCommand("composer", ["install", "--no-interaction"], { cwd: rootDir, allowFailure: true });

  if (result.exitCode === outdatedLockExitCode && (await toolingRepairsLock(context))) {
    reporter.warn(
      "composer.lock is out of date with composer.json. The tooling stage updates it when a tooling install didn't finish.",
    );

    return;
  }

  if (result.exitCode !== 0) throw new CommandError("composer", result);
}
