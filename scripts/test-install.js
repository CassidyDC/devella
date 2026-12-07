/**
 * Full Install Test
 * @file Run `devella install` end to end with Docker, DDEV, and WordPress in a throwaway project, then remove it.
 *
 * The test installs into a new temporary directory under a DDEV project named `devella-test-` with a random
 * suffix, so it can't collide with a real project. Afterwards, even when a check fails or the run is
 * interrupted, it deletes that DDEV project with `ddev delete --omit-snapshot --yes` and removes the directory,
 * then confirms that neither is left behind.
 *
 * The custom plugin's files are put in place before the install, as a clone of the site's repository would
 * have them, so the fresh install covers both ways a custom directory is activated: the theme starter that
 * Devella writes, and a plugin directory that already holds files.
 *
 * Usage: `npm run test:install`, or `npm run test:install -- --force-failure` to stop the install after DDEV
 * starts and confirm that the cleanup still runs.
 *
 * `DEVELLA_TEST_BROWSER_LOG` names a file that a browser stub appends each opened URL to. When it's set, as in
 * the Ubuntu VM, `ddev launch` runs for real and the log must show the admin dashboard. Otherwise the call is
 * recorded without opening a browser.
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCli } from "../src/cli/run.js";
import { configFilename } from "../src/config/store.js";
import { starterFiles, starterPhpVersion } from "../src/install/starters.js";
import { runCommand as execute } from "../src/system/process.js";

// Node's test runner matches files named test-*.js, so refuse to run as a unit test.
if (process.env.NODE_TEST_CONTEXT) {
  console.error("This script installs packages and isn't a unit test. Run it through npm.");
  process.exit(1);
}

const forceFailure = process.argv.includes("--force-failure");
const browserLog = process.env.DEVELLA_TEST_BROWSER_LOG;
const suffix = randomBytes(4).toString("hex");
const projectName = `devella-test-${suffix}`;
const rootDir = await realpath(await mkdtemp(path.join(tmpdir(), `devella-install-${suffix}-`)));
const password = randomBytes(12).toString("hex");

const settings = {
  ddev: { projectName, localhost: false, spatieRay: false },
  wordpress: {
    adminUsername: "admin",
    adminEmail: "admin@example.test",
    siteTitle: "Devella Install Test",
    siteTagline: "",
    coreDir: "/wordpress",
    cleanState: true,
    postnamePermalinks: true,
    homepage: true,
    debug: true,
    debugScript: true,
    debugDisplayHidden: true,
    debugLog: true,
    debugLogPath: "/wp-content/logs/wp-errors.log",
    projectType: "Both",
    wpDevMode: "All",
    wpEnvType: "Local",
  },
  plugin: {
    custom: true,
    useNamespace: false,
    customName: "Install Test Plugin",
    customSlug: "install-test-plugin",
    customFunctionPrefix: "install_test_plugin_",
    ai1wm: false,
  },
  theme: {
    custom: true,
    useNamespace: true,
    customName: "Install Test Theme",
    customSlug: "install-test-theme",
    customNamespace: "CassidyDC\\InstallTestTheme",
    defaultTheme: true,
  },
  git: { enabled: true },
  devConfig: { docs: true },
};

/** Answers to the questions the wizard asks on every run, with saved answers supplying the rest. */
const answers = {
  answer: "run",
  reuse: "Continue with existing config",
  adminUsername: settings.wordpress.adminUsername,
  adminPassword: password,
  adminEmail: settings.wordpress.adminEmail,
};

/**
 * Answer the wizard's questions, failing on any question the saved configuration should have answered.
 *
 * @param {{name: string}} options Enquirer prompt options.
 * @returns {Promise<object>} The answer keyed by the prompt name.
 * @throws {Error} If the wizard asks an unexpected question.
 */
async function prompt({ name }) {
  if (!Object.hasOwn(answers, name)) throw new Error(`Unexpected wizard question: ${name}`);
  return { [name]: answers[name] };
}

const calls = [];
let launched = false;
let forcedFailureRaised = false;

/**
 * Run real commands, record them, stub the browser on the Mac, and stop after DDEV starts when forced.
 *
 * @param {string} command Executable name.
 * @param {string[]} args Arguments for the executable.
 * @param {object} options Process options for the shared runner.
 * @returns {Promise<import("../src/system/process.js").CommandResult>} Process result.
 * @throws {Error} When the forced failure is requested and DDEV has started.
 */
async function runCommand(command, args, options) {
  calls.push([command, ...args]);

  if (command === "ddev" && args[0] === "launch") {
    launched = true;
    if (!browserLog) return { stdout: "", stderr: "", exitCode: 0, signal: null };
  }

  const result = await execute(command, args, options);

  if (forceFailure && command === "ddev" && args[0] === "start") {
    forcedFailureRaised = true;
    throw new Error("Forced failure after DDEV started, to check the cleanup.");
  }

  return result;
}

/**
 * Run a command in the project and return its result without rejecting on a nonzero exit.
 *
 * @param {string} command Executable name.
 * @param {string[]} args Arguments for the executable.
 * @returns {Promise<import("../src/system/process.js").CommandResult>} Captured result.
 */
const probe = (command, args) => execute(command, args, { cwd: rootDir, output: "capture", allowFailure: true });

/**
 * Write the custom plugin's files before the install, the way a clone of the site's repository holds them.
 *
 * @returns {Promise<void>} Resolves when the plugin directory holds its main file.
 */
async function clonePlugin() {
  const { customName: name, customSlug: slug, customFunctionPrefix: prefix } = settings.plugin;
  const directory = path.join(rootDir, "wp-content/plugins", slug);
  const options = { name, slug, prefix, requiresWordPress: "6.0", requiresPhp: starterPhpVersion };

  await mkdir(directory, { recursive: true });

  for (const [file, content] of Object.entries(starterFiles("plugin", options))) {
    await writeFile(path.join(directory, file), content);
  }
}

/**
 * Run `devella install` through the CLI entry point with the scripted wizard answers.
 *
 * @returns {Promise<number>} The CLI's exit code.
 */
const install = () => runCli(["install", "--no-header", "--no-clear"], { rootDir, prompt, runCommand });

/**
 * Check what a successful fresh install and rerun leave behind.
 *
 * @returns {Promise<void>} Resolves when every check passes.
 * @throws {assert.AssertionError} If a check fails.
 */
async function checkInstall() {
  assert.equal((await probe("ddev", ["wp", "core", "is-installed"])).exitCode, 0, "WordPress is not installed.");
  const saved = JSON.parse(await readFile(path.join(rootDir, configFilename), "utf8"));

  assert.equal(saved.wordpress.adminPassword, undefined, "The administrator password was saved.");
  const theme = (await probe("ddev", ["wp", "theme", "list", "--status=active", "--field=name"])).stdout.trim();
  const plugins = (await probe("ddev", ["wp", "plugin", "list", "--status=active", "--field=name"])).stdout;

  assert.equal(theme, settings.theme.customSlug, "The starter theme is not the active theme.");
  const topLevel = (await probe("git", ["rev-parse", "--show-toplevel"])).stdout.trim();

  assert.equal(await realpath(topLevel), rootDir, "The project is not the root of a Git repository.");

  for (const [relative, expected] of [
    [`wp-content/themes/${settings.theme.customSlug}/style.css`, false],
    [`wp-content/plugins/${settings.plugin.customSlug}/${settings.plugin.customSlug}.php`, false],
    [configFilename, false],
    ["wordpress/index.php", true],
    ["vendor/autoload.php", true],
    ["wp-config-ddev.php", true],
  ]) {
    const ignored = (await probe("git", ["check-ignore", "-q", relative])).exitCode === 0;

    assert.equal(ignored, expected, `${relative} should ${expected ? "" : "not "}be ignored by Git.`);
  }

  assert.ok(
    plugins.split(/\s+/).includes(settings.plugin.customSlug),
    "The custom plugin, whose files were in place before the install, is not active.",
  );
  assert.ok(launched, "The admin dashboard was not opened.");

  if (browserLog) {
    const opened = await readFile(browserLog, "utf8");

    assert.match(opened, new RegExp(`${projectName}\\.ddev\\.site/wp-admin/`), "ddev launch didn't open wp-admin/.");
  }
}

/**
 * Delete the DDEV project and the throwaway directory, then confirm that neither is left.
 *
 * @returns {Promise<string[]>} Problems found after the cleanup.
 */
async function cleanup() {
  const problems = [];
  const deleted = await probe("ddev", ["delete", "--omit-snapshot", "--yes", projectName]).catch((error) => error);

  await rm(rootDir, { recursive: true, force: true });
  const listed = await execute("ddev", ["list", "--json-output"], { cwd: tmpdir(), output: "capture" });
  const projects = JSON.parse(listed.stdout).raw ?? [];

  if (projects.some((project) => project?.name === projectName)) {
    problems.push(`DDEV project ${projectName} is still registered. ${deleted.stderr ?? deleted.message ?? ""}`.trim());
  }

  try {
    await access(rootDir);
    problems.push(`The project directory ${rootDir} still exists.`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  return problems;
}

let cleaning = null;

/**
 * Clean up once, even when an interrupt arrives during a run.
 *
 * @returns {Promise<string[]>} Problems found after the cleanup.
 */
const cleanupOnce = () => (cleaning ??= cleanup());

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    console.error(`\nInterrupted; removing ${projectName} and ${rootDir}.`);
    for (const problem of await cleanupOnce()) console.error(problem);
    process.exit(130);
  });
}

let failure = null;

console.log(`Installing into ${rootDir} as DDEV project ${projectName}.`);

try {
  // Fail here, with the command's own error, when a tool the install needs is missing.
  const required = ["docker", "ddev", "composer", "php"];

  for (const command of required) await execute(command, ["--version"], { cwd: rootDir, output: "capture" });

  await writeFile(path.join(rootDir, configFilename), JSON.stringify(settings, null, 2) + "\n");
  await clonePlugin();
  const first = await install();

  if (forceFailure) {
    assert.ok(forcedFailureRaised, "The install failed before DDEV started.");
    assert.equal(first, 1, "The forced failure didn't fail the install.");
  } else {
    assert.equal(first, 0, "The fresh install failed.");
    await checkInstall();
    calls.length = 0;
    launched = false;
    assert.equal(await install(), 0, "The rerun failed.");

    assert.ok(
      !calls.some((call) => call.join(" ").startsWith("ddev wp core install")),
      "The rerun installed WordPress again.",
    );

    await checkInstall();
  }
} catch (error) {
  failure = error;
} finally {
  const problems = await cleanupOnce();

  for (const problem of problems) console.error(problem);
  if (problems.length) failure ??= new Error("The cleanup left files or a DDEV project behind.");
}

if (failure) {
  console.error(`test:install failed: ${failure.message}`);
  process.exitCode = 1;
} else {
  console.log(
    forceFailure
      ? `test:install passed: the forced failure stopped the install, and ${projectName} and its directory were removed.`
      : `test:install passed: fresh install and rerun of ${projectName}, then its DDEV project and directory were removed.`,
  );
}
