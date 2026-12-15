/**
 * Starter Files
 * @file Write starter theme and plugin files into new or empty custom directories.
 */

import path from "node:path";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { childLocalScope } from "../config/settings.js";
import { assertProjectPath } from "../system/paths.js";
import { parseJson } from "../system/json.js";
import { meetsMinimum, parseVersion } from "../system/versions.js";
import { readOptionalFile } from "./filesystem.js";
import { newDdevPhpVersion } from "./integrations/ddev.js";
import { renderPlugin, renderThemeFunctions, renderThemeIndex, renderThemeStyle } from "./templates/starters.js";

/** `Requires PHP` in starter headers. */
export const starterPhpVersion = "8.4";

/**
 * Read the major and minor WordPress version that Composer locked, such as `6.8`.
 *
 * @param {string} rootDir Absolute project directory.
 * @returns {Promise<string>} Version for the `Requires at least` header.
 * @throws {Error} If `composer.lock` is missing, invalid, or doesn't list `roots/wordpress`.
 */
export async function lockedWordPressVersion(rootDir) {
  const text = await readOptionalFile(await assertProjectPath(rootDir, "composer.lock"));
  let lock;

  try {
    lock = parseJson(text);
  } catch {
    throw new Error("composer.lock is missing or invalid, so the WordPress version for starter headers is unknown.");
  }

  const packages = [...(lock?.packages ?? []), ...(lock?.["packages-dev"] ?? [])];
  const version = parseVersion(packages.find((entry) => entry?.name === "roots/wordpress")?.version ?? "");

  if (!version) throw new Error("composer.lock doesn't list a roots/wordpress version for the starter headers.");

  return `${version[0]}.${version[1]}`;
}

/**
 * List the starter files for a custom theme or plugin.
 *
 * @param {"theme"|"plugin"} kind Custom directory type.
 * @param {import("./templates/starters.js").StarterOptions} options Values the files are rendered from.
 * @returns {Record<string, string>} File names inside the directory mapped to their contents.
 */
export function starterFiles(kind, options) {
  if (kind === "plugin") return { [`${options.slug}.php`]: renderPlugin(options) };

  return {
    "style.css": renderThemeStyle(options),
    "index.php": renderThemeIndex(options),
    "functions.php": renderThemeFunctions(options),
  };
}

/**
 * Build the warning shown when DDEV runs an older PHP than a starter requires.
 *
 * @param {string|null} phpVersion PHP version the DDEV configuration selects, or null when it sets none.
 * @param {{tooling?: {enabled?: boolean, scope?: string}}} settings Normalized settings, to mention Configra when tooling is on.
 * @returns {string} Warning text.
 */
export function starterPhpWarning(phpVersion, settings) {
  const current = phpVersion ? `PHP ${phpVersion}` : "DDEV's default PHP";

  // Configra reads a nested child's header on every run, and saves the target it read in every other scope.
  const savesTarget = settings.tooling?.enabled && settings.tooling.scope !== childLocalScope;

  const configra = savesTarget
    ? " If you lower it, also change php.targetVersion in .configra/config.json and rerun, because Configra's saved target doesn't follow the header."
    : "";

  return `.ddev/config.yaml selects ${current}, below the starters' Requires PHP ${starterPhpVersion}, so WordPress won't activate them. Raise php_version in .ddev/config.yaml, or lower the Requires PHP header.${configra}`;
}

/**
 * Write starter files into each custom theme and plugin directory that is new or empty.
 * A directory that already holds files, such as a cloned theme, is left untouched.
 *
 * @param {import("./run.js").InstallContext} context Project root, settings, reporter, and preflight facts.
 * @returns {Promise<{theme: boolean, plugin: boolean}>} Which starters this run wrote.
 * @throws {Error} If a path is unsafe, the WordPress version is unknown, or a write fails.
 */
export async function prepareStarters({ rootDir, settings, reporter, facts }) {
  const written = { theme: false, plugin: false };
  const kinds = ["theme", "plugin"].filter((kind) => settings[kind].custom);

  if (!kinds.length) return written;

  reporter.heading("Adding Starter Files");
  let requiresWordPress;

  for (const kind of kinds) {
    const {
      customName: name,
      customSlug: slug,
      customNamespace: namespace,
      customFunctionPrefix: prefix,
    } = settings[kind];

    const relative = `wp-content/${kind}s/${slug}`;
    const directory = await assertProjectPath(rootDir, relative);

    await mkdir(directory, { recursive: true });

    if ((await readdir(directory)).length) {
      reporter.dim(`${relative} already holds files, so no starter files were added.`);
      continue;
    }

    requiresWordPress ??= await lockedWordPressVersion(rootDir);
    const options = { name, slug, namespace, prefix, requiresWordPress, requiresPhp: starterPhpVersion };

    for (const [file, content] of Object.entries(starterFiles(kind, options))) {
      const filename = await assertProjectPath(rootDir, path.posix.join(relative, file));

      await writeFile(filename, content, { flag: "wx" });
      reporter.success(`Created ${relative}/${file}.`);
    }

    written[kind] = true;
  }

  // A new DDEV configuration selects PHP 8.4; an existing one keeps its version.
  const phpVersion = facts?.ddevPhpVersion === undefined ? newDdevPhpVersion : facts.ddevPhpVersion;

  if ((written.theme || written.plugin) && !meetsMinimum(phpVersion ?? "", starterPhpVersion)) {
    reporter.warn(starterPhpWarning(phpVersion, settings));
  }

  return written;
}
