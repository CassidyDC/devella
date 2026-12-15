/**
 * Installation Preflight
 * @file Check project dependencies, paths, and existing files before installation.
 */

import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { parseDocument, isMap } from "yaml";
import { assertProjectPath, projectRelativePath } from "../system/paths.js";
import { configFilename } from "../config/store.js";
import { projectDirectories, projectFiles, readOptionalFile } from "./filesystem.js";
import { renderIndex } from "./templates/wordpress.js";
import { readDdevPhpVersion, updateDdevConfig } from "./integrations/ddev.js";
import { meetsMinimum, minimumDdevVersion, minimumHostPhpVersion, minimumVersions } from "../system/versions.js";
import { readComposer } from "./integrations/composer.js";
import { minimumNames, readVersionDocument } from "./integrations/configra.js";

/**
 * Inspect project paths and existing bootstrap files without changing them.
 *
 * @param {import("./run.js").InstallContext} context Project directory and normalized settings.
 * @returns {Promise<{composer: object|null}>} Existing parsed Composer manifest, if present.
 * @throws {Error} If an existing path, bootstrap file, or Composer setting conflicts with the installation.
 */
export async function inspectProject(context) {
  const { rootDir, settings } = context;
  const root = await stat(rootDir);

  if (!root.isDirectory()) throw new Error("The project path must be a directory.");

  await access(rootDir, constants.R_OK | constants.W_OK | constants.X_OK);
  const directories = projectDirectories(context);

  const fileNames = [
    ...Object.keys(projectFiles(context)),
    configFilename,
    "composer.json",
    ".ddev/config.yaml",
    "wp-config.php",
    "wp-config-ddev.php",
  ];

  for (const relative of [...directories, ...fileNames]) {
    const filename = await assertProjectPath(rootDir, relative);

    try {
      const entry = await stat(filename);

      if (directories.includes(relative) ? !entry.isDirectory() : !entry.isFile())
        throw new Error(`Existing ${relative} has the wrong file type.`);

      await access(filename, constants.R_OK | constants.W_OK);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  const composerText = await readOptionalFile(await assertProjectPath(rootDir, "composer.json"));
  const composer = composerText === null ? null : readComposer(composerText);
  const installDir = composer?.extra?.["wordpress-install-dir"];

  if (
    composer?.config?.["allow-plugins"] === false ||
    composer?.config?.["allow-plugins"]?.["roots/wordpress-core-installer"] === false
  ) {
    throw new Error("Composer explicitly disables roots/wordpress-core-installer. Allow it before installing.");
  }

  if (installDir !== undefined && projectRelativePath(installDir) !== settings.wordpress.coreDir) {
    throw new Error(
      "composer.json points to a different WordPress core directory. Align it with the wizard settings before installing.",
    );
  }

  const wpCliText = await readOptionalFile(await assertProjectPath(rootDir, "wp-cli.yml"));

  if (wpCliText !== null) {
    const document = parseDocument(wpCliText);

    if (document.errors.length || !isMap(document.contents))
      throw new Error("wp-cli.yml must contain a valid YAML mapping.");

    const core = document.get("path");

    if (typeof core !== "string" || projectRelativePath(core) !== settings.wordpress.coreDir) {
      throw new Error(
        "wp-cli.yml points to a different WordPress core directory. Align it with the wizard settings before installing.",
      );
    }
  }

  const index = await readOptionalFile(await assertProjectPath(rootDir, "index.php"));

  if (index !== null) {
    const expected = renderIndex(settings.wordpress.coreDir);
    // Recognize the old generated bootstrap too. Custom bootstraps require manual alignment.
    const legacy = `require_once __DIR__ . '/${settings.wordpress.coreDir}/index.php';`;

    if (index.trim() !== expected.trim() && !index.trim().endsWith(legacy)) {
      throw new Error(
        "Existing index.php is not a compatible WordPress bootstrap. Review it and align it with the selected core directory before installing.",
      );
    }
  }

  return { composer };
}

/**
 * Check the installed Configra's contract and the minimum versions it reports, before any project write.
 * Node.js and npm are compared on every run, PHP and Composer when the PHP tools have a custom theme or
 * plugin to check, because Configra needs those two only for the PHP tools, and Git when it is used.
 *
 * @param {import("./run.js").InstallContext} context Project root, settings, runner, and the installed Configra.
 * @param {Record<string, string>} found Version text of each program, by Configra's name for it.
 * @param {boolean} usesGit Whether Git setup or hooks are on.
 * @returns {Promise<void>} Resolves when every compared program meets Configra's minimum.
 * @throws {Error} If Configra's version document can't be read, or a program is older than its minimum.
 */
async function checkConfigraRequirements(context, found, usesGit) {
  const { rootDir, settings } = context;
  const { configra, minimums } = await readVersionDocument(context, rootDir);
  const usesPhpTools = !!(settings.theme.custom || settings.plugin.custom);
  const compared = ["node", "npm", ...(usesPhpTools ? ["php", "composer"] : []), ...(usesGit ? ["git"] : [])];

  for (const name of compared) {
    if (meetsMinimum(found[name], minimums[name])) continue;

    throw new Error(
      `Configra ${configra} needs ${minimumNames[name]} ${minimums[name]} or later, but found: ${found[name].trim() || "no version"}. Upgrade ${minimumNames[name]}, or turn off development tooling, then rerun the installer.`,
    );
  }
}

/**
 * Check required tools, Docker, DDEV registration, and existing project configuration.
 *
 * @param {import("./run.js").InstallContext} context Project directory, settings, runner, and reporter.
 * @returns {Promise<{composer: object|null, registeredProject: boolean, ddevPhpVersion: string|null|undefined}>} Preflight facts for later install stages. `ddevPhpVersion` is undefined when Devella will create the DDEV configuration.
 * @throws {Error} If a dependency is missing, Docker is unavailable, or a project conflict is found.
 */
export async function preflight(context) {
  const facts = await inspectProject(context);
  const { rootDir, runCommand, reporter } = context;

  reporter.warn("Checking Installation Requirements");

  const versions = {};
  const { git, tooling } = context.settings;
  const usesGit = !!(git.enabled || tooling.hooks);
  // Without Configra the tooling stage is skipped, and so are its checks.
  const usesConfigra = !!(tooling.enabled && context.configra);
  const commands = ["ddev", "composer", "php", "docker", ...(usesGit ? ["git"] : []), ...(usesConfigra ? ["npm"] : [])];

  for (const command of commands) {
    versions[command] = (await runCommand(command, ["--version"], { cwd: rootDir, output: "capture" })).stdout;
  }

  // Read the line that starts with the version, so a startup warning printed before it can't be mistaken for it.
  const phpVersion = versions.php.match(/^PHP (\d+\.\d+(?:\.\d+)?)/m)?.[1] ?? "";

  if (!meetsMinimum(phpVersion, minimumHostPhpVersion)) {
    throw new Error(
      `PHP ${minimumHostPhpVersion} or later is required on the host, but found: ${phpVersion ? `PHP ${phpVersion}` : "no version"}. Composer runs with the host's PHP, and the composer.json and starter files Devella creates require PHP 8.4. Upgrade PHP, then rerun the installer.`,
    );
  }

  if (!meetsMinimum(versions.ddev, minimumDdevVersion)) {
    throw new Error(
      `DDEV ${minimumDdevVersion} or later is required for PHP 8.4 support, but found: ${versions.ddev.trim() || "no version"}. Upgrade DDEV, then rerun the installer.`,
    );
  }

  if (usesGit && !meetsMinimum(versions.git, minimumVersions.git)) {
    throw new Error(
      `Git ${minimumVersions.git} or later is required, but found: ${versions.git.trim() || "no version"}. Upgrade Git, then rerun the installer.`,
    );
  }

  if (usesConfigra) {
    const node = context.nodeVersion ?? process.versions.node;

    await checkConfigraRequirements(context, { ...versions, php: phpVersion, node }, usesGit);
  }

  try {
    await runCommand("docker", ["info"], { cwd: rootDir, output: "capture" });
  } catch (error) {
    throw new Error("Docker is unavailable. Start your Docker provider, then rerun the installer.", { cause: error });
  }

  const { stdout } = await runCommand("ddev", ["list", "--json-output"], { cwd: rootDir, output: "capture" });
  let projects;

  try {
    projects = JSON.parse(stdout).raw;
  } catch (error) {
    throw new Error("Could not read the registered DDEV projects. Resolve the DDEV list error before retrying.", {
      cause: error,
    });
  }

  if (!Array.isArray(projects)) throw new Error("DDEV list did not return a project list.");

  const registered = projects.find((project) => project?.name === context.settings.ddev.projectName);

  if (registered) {
    if (typeof registered.approot !== "string" || (await realpath(registered.approot)) !== (await realpath(rootDir))) {
      throw new Error(
        "This DDEV project name is registered to a different directory. Choose another name before installing.",
      );
    }
  }

  const config = await readOptionalFile(await assertProjectPath(rootDir, ".ddev/config.yaml"));

  if (config !== null) {
    // Validate before Composer or filesystem writes; the DDEV stage performs the same validation.
    updateDdevConfig(config, context.settings);
  }

  const ddevPhpVersion = config === null ? undefined : readDdevPhpVersion(config);

  return { ...facts, registeredProject: !!registered, ddevPhpVersion };
}
