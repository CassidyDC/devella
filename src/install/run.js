/**
 * Installer Runner
 * @file Coordinate wizard answers, project preparation, DDEV, Composer, WordPress setup, and development tooling.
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
import { setupTooling } from "./tooling.js";
import { prepareComposer } from "./integrations/composer.js";
import { findConfigra, ToolingError } from "./integrations/configra.js";
import { setupDdev } from "./integrations/ddev.js";
import { setupWordPress } from "./integrations/wordpress.js";

/**
 * @typedef {object} InstallContext
 * @property {string} rootDir Absolute project directory.
 * @property {import('../config/normalize.js').InstallSettings} settings Validated execution settings.
 * @property {typeof execute} runCommand Subprocess adapter.
 * @property {ReturnType<import('../cli/ui/reporter.js').createReporter>} reporter Terminal adapter.
 * @property {(options: object) => Promise<object>} [prompt] Interactive prompt adapter.
 * @property {boolean} [interactive] Whether a terminal is attached, so the tooling stage can ask about conflicts.
 * @property {import("./integrations/configra.js").Configra|null} [configra] The installed Configra, or null when it isn't found.
 * @property {string} [nodeVersion] The running Node.js version, which preflight compares with Configra's minimum.
 * @property {{registeredProject: boolean, ddevPhpVersion?: string|null}} [facts] Read-only preflight results.
 * @property {{theme: boolean, plugin: boolean}} [starters] Starters written in this run.
 * @property {{repositoryRoot: boolean, children: Record<string, boolean>, moving: Record<string, "deferred"|"refused">}} [git] Whether the project is the root of a Git repository after the Git stage, each standalone child that is one, by its path, and the standalone children that the site's tooling still selects.
 * @property {{phpVersion: string|null}} [ddev] PHP version the DDEV configuration selects.
 */

/**
 * Run the wizard, preflight checks, and each installation stage in order.
 * The tooling stage follows WordPress, so its failure never blocks a working site, and the admin dashboard
 * opens last, only when every stage succeeded.
 *
 * @param {{rootDir: string, reporter: object, prompt?: (options: object) => Promise<object>, runCommand?: typeof execute, nodeVersion?: string, findConfigra?: typeof findConfigra, interactive?: boolean}} options Project root, reporter, optional prompt and process adapters, the running Node.js version, the Configra resolver, and whether a terminal is attached.
 * @returns {Promise<object>} WordPress installation outcome, including whether this was a fresh install.
 * @throws {CancelledError|ToolingError|Error} If Node.js is too old, the wizard is cancelled, or any installation stage fails. A tooling failure has already been reported when it is thrown.
 */
export async function runInstaller({
  rootDir,
  reporter,
  prompt,
  runCommand = execute,
  nodeVersion = process.versions.node,
  findConfigra: resolveConfigra = findConfigra,
  interactive,
}) {
  assertNodeVersion(nodeVersion);

  const ask = prompt ?? (await createPrompt());
  await ensureDockerProvider({ rootDir, reporter, prompt: ask, runCommand });

  const configra = resolveConfigra();
  const environment = await inspectEnvironment(rootDir, configra);
  const result = await runWizard({ rootDir, reporter, prompt: ask, environment });
  const settings = normalizeSettings(result.settings, rootDir, environment);

  const context = {
    rootDir,
    settings,
    runCommand,
    reporter,
    prompt: ask,
    // An injected prompt answers for a terminal. Otherwise conflicts are asked about only in a real one.
    interactive: interactive ?? (prompt !== undefined || (!!process.stdin.isTTY && !!process.stdout.isTTY)),
    configra,
    nodeVersion,
  };

  await saveConfig(rootDir, result.settings, { restart: result.restart });
  context.facts = await preflight(context);
  await prepareFilesystem(context);
  await prepareComposer(context);
  context.starters = await prepareStarters(context);
  context.git = await setupGit(context);
  context.ddev = await setupDdev(context);
  const outcome = await setupWordPress(context);

  reporter.success("WordPress setup complete.");

  try {
    await setupTooling(context);
  } catch (error) {
    if (!(error instanceof ToolingError)) throw error;

    await reportToolingFailure(context, error);

    throw error;
  }

  reporter.info("");
  reporter.success("The devella installation process is all finished!");
  reporter.info("");
  reporter.info("Opening the WordPress admin dashboard...");
  await runCommand("ddev", ["launch", "wp-admin/"], { cwd: rootDir });

  return outcome;
}

/**
 * Report a tooling failure after WordPress succeeded: the error, then where the working site is.
 * The error is marked as reported, so the CLI exits with 1 without printing it a second time.
 *
 * @param {InstallContext} context Project root, runner, and reporter.
 * @param {ToolingError} error The tooling failure.
 * @returns {Promise<void>} Resolves after the messages are printed.
 */
async function reportToolingFailure({ rootDir, runCommand, reporter }, error) {
  let url = "";

  try {
    const { stdout } = await runCommand("ddev", ["exec", "printenv", "DDEV_PRIMARY_URL"], {
      cwd: rootDir,
      output: "capture",
    });

    if (/^https?:\/\/[^\s]+$/.test(stdout.trim())) url = stdout.trim();
  } catch (lookupError) {
    if (lookupError?.signal === "SIGINT") throw lookupError;
  }

  reporter.info("");
  reporter.error(error.message);
  reporter.info("");
  reporter.info(`The WordPress site is ready${url ? ` at ${url}` : ""}. Open it with \`ddev launch\`.`);
  error.reported = true;
}

/**
 * Look up the facts that decide which wizard questions apply, without running any tool.
 *
 * @param {string} rootDir Absolute project directory.
 * @param {import("./integrations/configra.js").Configra|null} configra The installed Configra, or null.
 * @returns {Promise<import("../config/settings.js").SettingsEnvironment>} Git layout and Configra availability.
 */
async function inspectEnvironment(rootDir, configra) {
  return { git: { root: await findGitRoot(rootDir) }, configra: !!configra };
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
