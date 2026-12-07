/**
 * Installer Runner
 * @file Coordinate wizard answers, project preparation, DDEV, Composer, and WordPress setup.
 */

import { CancelledError, createPrompt, runWizard } from "../cli/wizard.js";
import { normalizeSettings } from "../config/normalize.js";
import { saveConfig } from "../config/store.js";
import { runCommand as execute } from "../system/process.js";
import { assertNodeVersion } from "../system/versions.js";
import { preflight } from "./preflight.js";
import { prepareFilesystem } from "./filesystem.js";
import { findGitRoot, setupGit } from "./git.js";
import { prepareStarters } from "./starters.js";
import { prepareComposer } from "./integrations/composer.js";
import { setupDdev } from "./integrations/ddev.js";
import { setupWordPress } from "./integrations/wordpress.js";

/**
 * @typedef {object} InstallContext
 * @property {string} rootDir Absolute project directory.
 * @property {import('../config/normalize.js').InstallSettings} settings Validated execution settings.
 * @property {typeof execute} runCommand Subprocess adapter.
 * @property {ReturnType<import('../cli/ui/reporter.js').createReporter>} reporter Terminal adapter.
 * @property {(options: object) => Promise<object>} [prompt] Interactive prompt adapter.
 * @property {{registeredProject: boolean, ddevPhpVersion?: string|null}} [facts] Read-only preflight results.
 * @property {{theme: boolean, plugin: boolean}} [starters] Starters written in this run.
 * @property {{repositoryRoot: boolean}} [git] Whether the project is the root of a Git repository after the Git stage.
 * @property {{phpVersion: string|null}} [ddev] PHP version the DDEV configuration selects.
 */

/**
 * Run the wizard, preflight checks, and each installation stage in order.
 *
 * @param {{rootDir: string, reporter: object, prompt?: (options: object) => Promise<object>, runCommand?: typeof execute, nodeVersion?: string}} options Project root, reporter, optional prompt and process adapters, and the running Node.js version.
 * @returns {Promise<object>} WordPress installation outcome, including whether this was a fresh install.
 * @throws {CancelledError|Error} If Node.js is too old, the wizard is cancelled, or any installation stage fails.
 */
export async function runInstaller({ rootDir, reporter, prompt, runCommand = execute, nodeVersion }) {
  assertNodeVersion(nodeVersion);

  const ask = prompt ?? (await createPrompt());
  await ensureDockerProvider({ rootDir, reporter, prompt: ask, runCommand });

  const environment = await inspectEnvironment(rootDir);
  const result = await runWizard({ rootDir, reporter, prompt: ask, environment });
  const settings = normalizeSettings(result.settings, rootDir, environment);
  const context = { rootDir, settings, runCommand, reporter };
  await saveConfig(rootDir, result.settings, { restart: result.restart });
  context.facts = await preflight(context);
  await prepareFilesystem(context);
  await prepareComposer(context);
  context.starters = await prepareStarters(context);
  context.git = await setupGit(context);
  context.ddev = await setupDdev(context);
  const outcome = await setupWordPress(context);

  reporter.success("WordPress setup complete.");
  reporter.info("");
  reporter.success("The devella installation process is all finished!");
  reporter.info("");

  return outcome;
}

/**
 * Look up the facts that decide which wizard questions apply, without running any tool.
 *
 * @param {string} rootDir Absolute project directory.
 * @returns {Promise<import("../config/settings.js").SettingsEnvironment>} Git layout and Configra availability.
 */
async function inspectEnvironment(rootDir) {
  return { git: { root: await findGitRoot(rootDir) }, configra: false };
}

/**
 * Keep prompting until Docker is available or the user cancels.
 *
 * @param {{rootDir: string, reporter: object, prompt: (options: object) => Promise<object>, runCommand: typeof execute}} options Project root, reporter, prompt adapter, and subprocess runner.
 * @returns {Promise<void>} Resolves once the Docker provider responds successfully.
 * @throws {CancelledError} If interrupted or explicitly cancelled by the user.
 */
async function ensureDockerProvider({ rootDir, reporter, prompt, runCommand }) {
  while (true) {
    try {
      await runCommand("docker", ["info"], { cwd: rootDir, output: "capture" });
      return;
    } catch (error) {
      if (error?.signal === "SIGINT") throw new CancelledError(130);

      reporter.error("");
      reporter.error("Docker is not available. Start your Docker provider before continuing the wizard.");
      reporter.error("");

      const { dockerProvider } = await prompt({
        type: "input",
        name: "dockerProvider",
        message: 'Start Docker, then press Enter to check again, or type "exit" to quit:',
        validate: (answer) =>
          answer.trim() === "" || answer.trim().toLowerCase() === "exit" || 'Press Enter to retry or type "exit".',
      });
      if (dockerProvider?.trim().toLowerCase() === "exit") throw new CancelledError();
    }
  }
}
