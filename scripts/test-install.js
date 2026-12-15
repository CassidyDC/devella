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
 * `--scope site`, `--scope standalone`, or `--scope child-local` turns on the tooling stage with that scope. It
 * needs Configra, which isn't a dependency yet, so it runs only inside `npm run test:vm -- --configra <path>`:
 * Devella is then loaded from the consumer project that holds the packed Devella and Configra side by side,
 * which `DEVELLA_TEST_CONSUMER` names. After the fresh install, the generated `npm run lint` and
 * `npm run format:check` must pass in every directory that has them, a first commit of every file must go
 * through the activated hooks in each repository, and the rerun must leave the lock files unchanged. Add
 * `--fail composer` or `--fail npm` to keep that package manager from its packages during Configra's first run:
 * the install must then report the tooling failure with WordPress installed, and the rerun must finish the
 * setup, past an outdated lock when the install that failed was the site's.
 *
 * `DEVELLA_TEST_BROWSER_LOG` names a file that a browser stub appends each opened URL to. When it's set, as in
 * the Ubuntu VM, `ddev launch` runs for real and the log must show the admin dashboard. Otherwise the call is
 * recorded without opening a browser.
 */

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Node's test runner matches files named test-*.js, so refuse to run as a unit test.
if (process.env.NODE_TEST_CONTEXT) {
  console.error("This script installs packages and isn't a unit test. Run it through npm.");
  process.exit(1);
}

/** The scope answer each `--scope` value stands for. */
const scopeAnswers = {
  site: "Site",
  standalone: "Standalone theme and plugin",
  "child-local": "Site with child-local tooling",
};

const forceFailure = process.argv.includes("--force-failure");

/**
 * Read a flag's value.
 *
 * @param {string} flag Flag name.
 * @returns {string|null} The value after the flag, or null without the flag.
 */
const flagValue = (flag) => (process.argv.includes(flag) ? (process.argv[process.argv.indexOf(flag) + 1] ?? "") : null);

const scope = flagValue("--scope");
const failingManager = flagValue("--fail");

if (scope !== null && !Object.hasOwn(scopeAnswers, scope)) {
  console.error(`Unknown scope ${scope}. Use ${Object.keys(scopeAnswers).join(", ")}.`);
  process.exit(1);
}

if (scope !== null && !process.env.DEVELLA_TEST_CONSUMER) {
  console.error("A tooling scope runs Configra, so it runs only inside `npm run test:vm -- --configra <path>`.");
  process.exit(1);
}

if (failingManager !== null && (scope === null || !["composer", "npm"].includes(failingManager))) {
  console.error("--fail takes composer or npm, and needs --scope.");
  process.exit(1);
}

// With a scope, Devella comes from the consumer project, where it finds the Configra installed beside it.
const packageRoot = scope
  ? path.join(path.resolve(process.env.DEVELLA_TEST_CONSUMER), "node_modules", "devella")
  : fileURLToPath(new URL("../", import.meta.url));

const [
  { runCli },
  { createReporter },
  { configFilename },
  { starterFiles, starterPhpVersion },
  { runCommand: execute },
] = await Promise.all(
  [
    "src/cli/run.js",
    "src/cli/ui/reporter.js",
    "src/config/store.js",
    "src/install/starters.js",
    "src/system/process.js",
  ].map((file) => import(pathToFileURL(path.join(packageRoot, file)).href)),
);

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
  ...(scope ? { tooling: { enabled: true, scope: scopeAnswers[scope], hooks: true, commitMessages: "Plain" } } : {}),
  devConfig: { docs: true },
};

const themePath = `wp-content/themes/${settings.theme.customSlug}`;
const pluginPath = `wp-content/plugins/${settings.plugin.customSlug}`;

/** The custom directories that are projects of their own, with their own repositories. */
const standalone = scope === "standalone" ? [themePath, pluginPath] : [];

/** Every directory that gets its own generated checks, relative to the project. */
const checkedDirectories = { site: ["."], standalone, "child-local": [".", themePath, pluginPath] }[scope] ?? [];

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
let managerFailureRaised = false;
const errors = [];
const warnings = [];

/**
 * Run a command while the package manager that should fail can't reach its packages.
 *
 * @param {() => Promise<object>} start Starts the command.
 * @returns {Promise<object>} The command's result.
 */
async function runOffline(start) {
  const cache = await mkdtemp(path.join(tmpdir(), `devella-install-${failingManager}-`));

  const values =
    failingManager === "npm"
      ? { npm_config_registry: "http://127.0.0.1:9/", npm_config_cache: cache, npm_config_fetch_retries: "0" }
      : { COMPOSER_DISABLE_NETWORK: "1", COMPOSER_CACHE_DIR: cache };

  const earlier = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));

  Object.assign(process.env, values);

  try {
    return await start();
  } finally {
    for (const [name, value] of Object.entries(earlier)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }

    await rm(cache, { recursive: true, force: true });
  }
}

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

  // Configra's first run starts npm and Composer, which inherit this process's environment.
  if (failingManager && !managerFailureRaised && command === process.execPath && args[1] === "init") {
    managerFailureRaised = true;

    return runOffline(() => execute(command, args, options));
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
const install = () => {
  const reporter = createReporter();

  // Show everything, and keep the errors and warnings for the checks.
  for (const [name, kept] of [
    ["error", errors],
    ["warn", warnings],
  ]) {
    const print = reporter[name];

    kept.length = 0;

    reporter[name] = (message) => {
      kept.push(message);
      print(message);
    };
  }

  return runCli(["install", "--no-header", "--no-clear"], { rootDir, prompt, runCommand, reporter });
};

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

  // The site's repository leaves a standalone theme or plugin to its own repository.
  for (const [relative, expected] of [
    [`${themePath}/style.css`, standalone.includes(themePath)],
    [`${pluginPath}/${settings.plugin.customSlug}.php`, standalone.includes(pluginPath)],
    [configFilename, false],
    ["wordpress/index.php", true],
    ["vendor/autoload.php", true],
    ["wp-config.php", true],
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
 * Run a command in a directory of the project, showing its output, and return its exit code.
 *
 * @param {string} relative Directory inside the project.
 * @param {string} command Executable name.
 * @param {string[]} args Arguments for the executable.
 * @returns {Promise<number|null>} Exit code.
 */
async function show(relative, command, args) {
  const result = await execute(command, args, { cwd: path.join(rootDir, relative), allowFailure: true });

  return result.exitCode;
}

/**
 * Check what the tooling stage must leave behind for a user: passing checks, and working hooks.
 *
 * @returns {Promise<void>} Resolves when every check passes.
 * @throws {assert.AssertionError} If a check fails.
 */
async function checkTooling() {
  for (const directory of checkedDirectories) {
    for (const entry of [
      "package.json",
      "package-lock.json",
      "node_modules",
      "composer.json",
      "composer.lock",
      "vendor",
    ]) {
      assert.ok(existsSync(path.join(rootDir, directory, entry)), `${entry} is missing in ${directory}.`);
    }

    // Only the directory that a repository's hooks cover as a whole holds a hook configuration.
    const hooked = directory === "." || standalone.includes(directory);

    assert.equal(existsSync(path.join(rootDir, directory, "lefthook.yml")), hooked, `lefthook.yml in ${directory}`);

    for (const script of ["lint", "format:check"]) {
      assert.equal(await show(directory, "npm", ["run", "--silent", script]), 0, `npm run ${script} in ${directory}`);
    }
  }

  for (const directory of [".", ...standalone]) {
    const hooks = directory !== "." || checkedDirectories.includes(".");

    assert.equal(await show(directory, "git", ["add", "--all"]), 0, `git add in ${directory}`);

    if (hooks) {
      // The commit-message hook is active when it turns down a subject the plain mode doesn't allow.
      assert.notEqual(
        await show(directory, "git", ["commit", "--quiet", "-m", "feat: add the tooling."]),
        0,
        `The commit-message hook let a prefixed subject through in ${directory}.`,
      );
    }

    assert.equal(
      await show(directory, "git", ["commit", "--quiet", "-m", "Add the installed site"]),
      0,
      `The first commit in ${directory} didn't go through.`,
    );

    const index = (
      await execute("git", ["ls-files", "--stage"], { cwd: path.join(rootDir, directory), output: "capture" })
    ).stdout;

    assert.doesNotMatch(index, /^160000 /m, `The first commit in ${directory} holds an embedded repository.`);
    assert.doesNotMatch(
      index,
      /\t(?:.*\/)?(?:node_modules|vendor)\//,
      `The first commit in ${directory} holds installed packages.`,
    );
  }

  for (const child of [themePath, pluginPath]) {
    const directory = standalone.includes(child) ? child : ".";
    const file = path.join(rootDir, child, "rejected.php");

    await writeFile(file, "<?php\nfunction ( {\n");
    assert.equal(await show(directory, "git", ["add", file]), 0, `git add in ${child}`);
    const committed = await show(directory, "git", ["commit", "--quiet", "-m", "Add a broken file"]);

    await show(directory, "git", ["reset", "--quiet", "--", file]);
    await rm(file);
    assert.notEqual(committed, 0, `The pre-commit hook let a broken PHP file through in ${child}.`);
  }
}

/**
 * Hash the lock files of every directory that has its own generated checks.
 *
 * @returns {Promise<Record<string, string>>} A digest for each lock file that exists, by its path.
 */
async function lockDigests() {
  const digests = {};

  for (const directory of checkedDirectories) {
    for (const name of ["package-lock.json", "composer.lock"]) {
      const file = path.join(rootDir, directory, name);

      if (existsSync(file))
        digests[file] = createHash("sha256")
          .update(await readFile(file))
          .digest("hex");
    }
  }

  return digests;
}

/**
 * Read what the site's `composer.lock` holds.
 *
 * @returns {Promise<{wordpress: string|undefined, names: string[]}>} The locked WordPress release, and every locked package name.
 */
async function lockedPackages() {
  const lock = JSON.parse(await readFile(path.join(rootDir, "composer.lock"), "utf8"));
  const packages = [...(lock.packages ?? []), ...(lock["packages-dev"] ?? [])];

  return {
    wordpress: packages.find((entry) => entry.name === "roots/wordpress")?.version,
    names: packages.map((entry) => entry.name),
  };
}

/**
 * Check the install that a package manager's failure stopped in the tooling stage, then the rerun that finishes it.
 *
 * @param {number} first Exit code of the fresh install.
 * @returns {Promise<void>} Resolves when every check passes.
 * @throws {assert.AssertionError} If a check fails.
 */
async function checkFailedInstall(first) {
  assert.ok(managerFailureRaised, "Configra never ran, so no install could fail in the tooling stage.");
  assert.equal(first, 1, "The tooling failure didn't fail the install.");

  // WordPress and tooling are reported separately: the site works, and only the tooling needs a rerun.
  assert.equal((await probe("ddev", ["wp", "core", "is-installed"])).exitCode, 0, "WordPress is not installed.");
  assert.ok(!launched, "The admin dashboard was opened although the tooling failed.");
  const failed = errors.filter((message) => message.includes("install") && message.includes(" failed."));
  const name = failingManager === "npm" ? "npm" : "Composer";

  // Configra installs at the site root first. In a nested site, only the children have Composer tools of their own.
  const child = failingManager === "npm" ? "the site" : "wp-content/";
  const where = { site: "the site", standalone: themePath, "child-local": child }[scope];

  assert.ok(
    failed.some((message) => message.includes(`the ${name} install`) && message.includes(where)),
    `No error names the failed install: ${errors.join(" ")}`,
  );

  const before = await lockedPackages();
  const siteTools = Object.keys(
    JSON.parse(await readFile(path.join(rootDir, "composer.json"), "utf8"))["require-dev"] ?? {},
  );

  // The site's lock is out of date only when Configra changed the site's own composer.json.
  const outdated = siteTools.some((tool) => !before.names.includes(tool));

  assert.equal(outdated, scope === "site", "Whether composer.lock lacks Configra's tools");
  calls.length = 0;
  assert.equal(await install(), 0, "The rerun after the failed install failed.");

  assert.equal(
    warnings.some((message) => message.includes("composer.lock is out of date")),
    outdated,
    "Whether the rerun warns about an outdated lock",
  );

  const after = await lockedPackages();

  assert.deepEqual(
    siteTools.filter((tool) => !after.names.includes(tool)),
    [],
    "composer.lock lacks a tool.",
  );
  assert.equal(after.wordpress, before.wordpress, "The locked WordPress release changed.");
  await checkInstall();
  await checkTooling();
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
  } else if (failingManager) {
    await checkFailedInstall(first);
  } else {
    assert.equal(first, 0, "The fresh install failed.");
    await checkInstall();
    if (scope) await checkTooling();

    const locks = await lockDigests();

    calls.length = 0;
    launched = false;
    assert.equal(await install(), 0, "The rerun failed.");

    assert.ok(
      !calls.some((call) => call.join(" ").startsWith("ddev wp core install")),
      "The rerun installed WordPress again.",
    );

    await checkInstall();

    for (const directory of checkedDirectories) {
      assert.ok(locks[path.join(rootDir, directory, "package-lock.json")], `No package-lock.json in ${directory}.`);
    }

    assert.deepEqual(await lockDigests(), locks, "The rerun changed a lock file.");

    for (const directory of scope ? [".", ...standalone] : []) {
      const { stdout } = await execute("git", ["status", "--porcelain"], {
        cwd: path.join(rootDir, directory),
        output: "capture",
      });

      assert.equal(stdout, "", `The rerun left changes in ${directory}.`);
    }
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
  const tooling = scope ? ` with the tooling scope "${scopeAnswers[scope]}"` : "";

  console.log(
    forceFailure
      ? `test:install passed: the forced failure stopped the install, and ${projectName} and its directory were removed.`
      : `test:install passed: fresh install and rerun of ${projectName}${tooling}${failingManager ? `, past a failed ${failingManager} install` : ""}, then its DDEV project and directory were removed.`,
  );
}
