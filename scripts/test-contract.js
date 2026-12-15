/**
 * Contract Test
 * @file Check, with a real Configra, that Devella's tooling stage sets up tooling that passes on the files Devella creates.
 *
 * Each case builds the site `devella install` creates, without Docker, and runs the tooling stage from the
 * installed Devella with the Configra installed beside it. The cases cover every row of the scope table: a site
 * without a custom theme or plugin, and both starters in both naming styles checked by the site, with tooling
 * of their own in the site's nested layout, and as standalone projects with their own repositories.
 *
 * A fresh setup must leave what a user runs first passing: `npm run lint`, `npm run format:check`, and a first
 * commit of every file through the activated hooks, which must also turn down a bad subject and a bad file in
 * each child. Its files, packages, and hooks must sit where the scope puts them, and an unchanged rerun must
 * leave the lock files and the working tree as they were. Other cases settle conflicts on a first setup and on
 * a rerun through the stage's prompt, recover from an npm and a Composer failure at the site root and in a
 * child, and make each move between the scopes.
 *
 * The test runs Configra for real, which installs npm and Composer packages, so it runs only in a VM guest,
 * through `npm run test:vm -- --configra <path>`. Pass case names to run only those, and `--keep` to leave the
 * sites in place for a look.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { consumerDirectory, loadDevella, run } from "./lib/guest.js";
import { childrenOf, prepareSite, recordingReporter, siteAnswers } from "./lib/site.js";

// Node's test runner matches files named test-*.js, so refuse to run as a unit test.
if (process.env.NODE_TEST_CONTEXT) {
  console.error("This script installs packages and isn't a unit test. Run it through the VM script.");
  process.exit(1);
}

/** The scope answers, as the wizard offers them. */
const scopes = {
  site: "Site",
  childLocal: "Site with child-local tooling",
  theme: "Standalone theme",
  plugin: "Standalone plugin",
  both: "Standalone theme and plugin",
};

/** The custom directories each standalone scope makes projects of their own. */
const standaloneKinds = { [scopes.theme]: ["theme"], [scopes.plugin]: ["plugin"], [scopes.both]: ["theme", "plugin"] };

/** The lock files an unchanged rerun must leave alone. */
const lockFiles = ["package-lock.json", "composer.lock"];

/** The line added by hand to a file Configra wrote, or the content of a file written before Configra ran. */
const marker = "Written by hand for the contract test.";

let tooling;

/**
 * Build the wizard answers for a case.
 *
 * @param {{scope: string, theme?: "namespace"|"prefix"|null, plugin?: "namespace"|"prefix"|null}} options The scope answer and the naming style of each starter.
 * @returns {object} Answers for `prepareSite`.
 */
function answersFor({ scope, theme = null, plugin = null }) {
  return siteAnswers({ theme, plugin, tooling: { enabled: true, scope, hooks: true, commitMessages: "Plain" } });
}

/**
 * Fail on a question the case didn't expect.
 *
 * @param {{message: string}} options Enquirer prompt options.
 * @returns {Promise<never>} Never resolves.
 * @throws {Error} Always.
 */
async function unexpectedPrompt({ message }) {
  throw new Error(`The tooling stage asked an unexpected question: ${message}`);
}

/**
 * Build a prompt that settles each conflict, keeping the project's content in the named files and applying
 * Configra's change to every other one.
 *
 * @param {string[]} [keeping=[]] Project-relative paths of the files whose content is kept.
 * @returns {{prompt: (options: object) => Promise<object>, asked: {message: string, kept: boolean}[]}} The prompt, and each question with whether the project's content was kept.
 */
function conflictPrompt(keeping = []) {
  const asked = [];

  return {
    asked,
    async prompt({ name, message, choices }) {
      const kept = keeping.some((file) => message.includes(file));

      asked.push({ message, kept });

      return { [name]: choices.find((choice) => choice === tooling.conflictChoices[kept ? "retain" : "replace"]) };
    },
  };
}

/**
 * Run Devella's stages up to Git on a site directory, then put the context together for the tooling stage.
 *
 * @param {string} rootDir Site root.
 * @param {object} answers Wizard answers from `answersFor`.
 * @returns {Promise<{settings: object, context: object, reporter: ReturnType<typeof recordingReporter>}>} Normalized settings, the tooling stage's context, and the reporter that keeps the warnings.
 */
async function prepare(rootDir, answers) {
  const reporter = recordingReporter();
  const { settings, context } = await prepareSite(rootDir, answers, { reporter });

  assert.ok(context.configra, "The installed Devella didn't find Configra.");

  return {
    settings,
    reporter,
    context: { ...context, prompt: unexpectedPrompt, interactive: true, nodeVersion: process.versions.node },
  };
}

/**
 * Run the tooling stage and return the failure it reports, if any.
 *
 * @param {object} context The tooling stage's context from `prepare`.
 * @param {(options: object) => Promise<object>} [prompt] A prompt for the questions the case expects.
 * @returns {Promise<Error|null>} The tooling failure, or null when the stage succeeded.
 */
async function setUp(context, prompt = unexpectedPrompt) {
  try {
    await tooling.setupTooling({ ...context, prompt });

    return null;
  } catch (error) {
    if (!(error instanceof tooling.ToolingError)) throw error;

    console.log(`  Tooling failure (${error.kind}): ${error.message}`);

    return error;
  }
}

/**
 * Run the stages the way `devella install` orders them without Docker, and expect the tooling stage to succeed.
 *
 * @param {string} rootDir Site root.
 * @param {object} answers Wizard answers from `answersFor`.
 * @param {(options: object) => Promise<object>} [prompt] A prompt for the questions the case expects.
 * @returns {Promise<{settings: object, warnings: string[]}>} Normalized settings and the warnings the run showed.
 */
async function install(rootDir, answers, prompt) {
  const { settings, context, reporter } = await prepare(rootDir, answers);
  const failure = await setUp(context, prompt);

  assert.equal(failure, null, "The tooling stage failed.");

  return { settings, warnings: reporter.warnings };
}

/**
 * Work out where a scope puts the tooling of a site.
 *
 * @param {string} rootDir Site root.
 * @param {object} settings Normalized settings.
 * @returns {{nested: boolean, siteTooled: boolean, site: object[], standalone: object[], projects: {directory: string, label: string}[], repositories: {directory: string, label: string, hooks: boolean}[]}} The site's own children, the standalone ones, each directory with its own checks, and each repository.
 */
function boundaries(rootDir, settings) {
  const kinds = standaloneKinds[settings.tooling.scope] ?? [];
  const children = childrenOf(settings).map((child) => ({ ...child, directory: path.join(rootDir, child.path) }));
  const standalone = children.filter((child) => kinds.includes(child.kind));
  const site = children.filter((child) => !kinds.includes(child.kind));
  const nested = settings.tooling.scope === scopes.childLocal;

  // A standalone scope gives the site a run of its own only while it keeps a child.
  const siteTooled = standalone.length === 0 || site.length > 0;
  const own = (child) => ({ directory: child.directory, label: child.path });

  return {
    nested,
    siteTooled,
    site,
    standalone,
    projects: [
      ...(siteTooled ? [{ directory: rootDir, label: "the site root" }] : []),
      ...(nested ? site.map(own) : []),
      ...standalone.map(own),
    ],
    repositories: [
      { directory: rootDir, label: "the site's repository", hooks: siteTooled },
      ...standalone.map((child) => ({ ...own(child), hooks: true })),
    ],
  };
}

/**
 * Read a JSON file.
 *
 * @param {...string} segments Path segments of the file.
 * @returns {Promise<object>} Parsed content.
 */
async function readJson(...segments) {
  return JSON.parse(await readFile(path.join(...segments), "utf8"));
}

/**
 * Check that the files, packages, hooks, and saved selections sit where the scope puts them.
 *
 * @param {string} rootDir Site root.
 * @param {object} settings Normalized settings.
 * @returns {Promise<void>} Resolves when every check passes.
 */
async function checkBoundaries(rootDir, settings) {
  const { nested, siteTooled, site, standalone } = boundaries(rootDir, settings);
  const has = (...segments) => existsSync(path.join(...segments));
  const applied = (await readJson(rootDir, "devella-config.json")).tooling?.applied ?? {};
  const targets = [...(siteTooled ? ["."] : []), ...standalone.map((child) => child.path)];

  assert.deepEqual(Object.keys(applied).sort(), targets.sort(), "The applied record doesn't name the targets.");

  for (const file of [
    ".configra/config.json",
    "package.json",
    "lefthook.yml",
    "node_modules",
    ".git/hooks/pre-commit",
  ]) {
    assert.equal(has(rootDir, file), siteTooled, `${file} at the site root`);
  }

  if (siteTooled) {
    const saved = await readJson(rootDir, ".configra/config.json");

    assert.equal(saved.project, "wordpress-site");
    assert.equal(saved.layout ?? "single", nested ? "nested" : "single", "The site's layout");
    assert.deepEqual([...(saved.packages ?? [])].sort(), site.map((child) => child.path).sort(), "The site's packages");

    for (const { path: child, kind, prefix, textDomain } of site) {
      assert.deepEqual(saved.wordpress.packages[child], { prefix, textDomain }, `The names of ${child}`);
      if (nested) assert.equal(saved.overrides?.[child]?.project, `wordpress-${kind}`, `The preset of ${child}`);
    }
  }

  for (const { path: child, directory } of site) {
    // A site child shares the site's repository and hooks. Only the nested layout gives it files of its own.
    const own = ["package.json", "package-lock.json", "node_modules", "composer.json", "composer.lock", "vendor"];

    for (const file of [".configra", ...own]) {
      assert.equal(has(directory, file), nested, `${file} in ${child}`);
    }

    for (const file of [".git", "lefthook.yml"]) assert.equal(has(directory, file), false, `${file} in ${child}`);
  }

  for (const { path: child, directory, kind, prefix, textDomain } of standalone) {
    for (const file of ["package.json", "lefthook.yml", "node_modules", ".git/hooks/pre-commit"]) {
      assert.ok(has(directory, file), `${file} is missing in ${child}`);
    }

    const saved = await readJson(directory, ".configra/config.json");

    assert.equal(saved.project, `wordpress-${kind}`);
    assert.equal(saved.packages, undefined, `${child} lists packages`);
    assert.deepEqual(saved.wordpress.packages, { ".": { prefix, textDomain } }, `The names of ${child}`);

    for (const file of ["package-lock.json", "composer.json", "composer.lock", "vendor"]) {
      assert.ok(has(directory, file), `${file} is missing in ${child}`);
    }

    // The site's repository leaves a standalone child to its own repository.
    const ignored = await run("git", ["check-ignore", "-q", "--no-index", `${child}/style.css`], { cwd: rootDir });

    assert.equal(ignored, 0, `The site's .gitignore doesn't ignore ${child}.`);
  }
}

/**
 * Run a command quietly and return what it printed.
 *
 * @param {string} cwd Working directory.
 * @param {string} command Executable name.
 * @param {string[]} args Arguments for the executable.
 * @returns {Promise<string>} Standard output.
 */
async function capture(cwd, command, args) {
  const { runCommand } = await loadDevella("src/system/process.js");

  return (await runCommand(command, args, { cwd, output: "capture" })).stdout;
}

/**
 * Run what a user runs first: the generated checks in every directory that has them, and a first commit of
 * every file in each repository, through the activated hooks.
 *
 * @param {string} rootDir Site root.
 * @param {object} settings Normalized settings.
 * @returns {Promise<void>} Resolves when every check passes.
 */
async function accept(rootDir, settings) {
  const { projects, repositories } = boundaries(rootDir, settings);

  for (const { directory, label } of projects) {
    for (const script of ["lint", "format:check"]) {
      console.log(`  npm run ${script} in ${label}`);
      assert.equal(
        await run("npm", ["run", "--silent", script], { cwd: directory }),
        0,
        `npm run ${script} in ${label}`,
      );
    }
  }

  for (const { directory, label, hooks } of repositories) {
    console.log(`  First commit in ${label}`);
    assert.equal(await run("git", ["add", "--all"], { cwd: directory }), 0, `git add in ${label}`);

    if (hooks) {
      // The commit-message hook is active when it turns down a subject the plain mode doesn't allow.
      const refused = await run("git", ["commit", "--quiet", "-m", "feat: add the tooling."], { cwd: directory });

      assert.notEqual(refused, 0, `The commit-message hook let a prefixed subject through in ${label}.`);
    }

    const committed = await run("git", ["commit", "--quiet", "-m", "Add the generated tooling"], { cwd: directory });

    assert.equal(committed, 0, `The first commit in ${label}`);
    const tracked = (await capture(directory, "git", ["ls-files"])).split("\n");
    const installed = tracked.filter((file) => /(?:^|\/)(?:node_modules|vendor)\//.test(file));

    assert.deepEqual(installed.slice(0, 5), [], `The first commit in ${label} holds installed packages.`);

    // Git lists a repository inside this one with mode 160000.
    const embedded = (await capture(directory, "git", ["ls-files", "--stage"])).match(/^160000 .*$/gm);

    assert.equal(embedded, null, `The first commit in ${label} holds an embedded repository.`);
  }

  await refuseBadFiles(rootDir, settings);
}

/**
 * Stage a file that the checks reject in each child, and check that the pre-commit hook stops the commit.
 *
 * @param {string} rootDir Site root.
 * @param {object} settings Normalized settings.
 * @returns {Promise<void>} Resolves when each commit was refused and the file is gone again.
 */
async function refuseBadFiles(rootDir, settings) {
  const { site, standalone, siteTooled } = boundaries(rootDir, settings);

  for (const { path: child, directory } of [...(siteTooled ? site : []), ...standalone]) {
    const file = path.join(directory, "rejected.php");
    const repository = standalone.some((entry) => entry.path === child) ? directory : rootDir;

    await writeFile(file, "<?php\nfunction ( {\n");
    assert.equal(await run("git", ["add", file], { cwd: repository }), 0, `git add in ${child}`);
    const committed = await run("git", ["commit", "--quiet", "-m", "Add a broken file"], { cwd: repository });

    await run("git", ["reset", "--quiet", "--", file], { cwd: repository });
    await rm(file);
    assert.notEqual(committed, 0, `The pre-commit hook let a broken PHP file through in ${child}.`);
  }
}

/**
 * Hash the lock files of every directory that has its own checks.
 *
 * @param {string} rootDir Site root.
 * @param {object} settings Normalized settings.
 * @returns {Promise<Record<string, string>>} A digest for each lock file that exists, by its path.
 */
async function lockDigests(rootDir, settings) {
  const digests = {};

  for (const { directory } of boundaries(rootDir, settings).projects) {
    for (const name of lockFiles) {
      const file = path.join(directory, name);

      if (existsSync(file))
        digests[file] = createHash("sha256")
          .update(await readFile(file))
          .digest("hex");
    }
  }

  return digests;
}

/**
 * Run the install again with the same answers, and check that it changed nothing.
 *
 * @param {string} rootDir Site root.
 * @param {object} answers The answers of the first run.
 * @returns {Promise<void>} Resolves when every check passes.
 */
async function rerunUnchanged(rootDir, answers) {
  console.log("  Unchanged rerun");
  const { settings, context } = await prepare(rootDir, answers);
  const before = await lockDigests(rootDir, settings);

  for (const { directory, label } of boundaries(rootDir, settings).projects) {
    assert.ok(before[path.join(directory, "package-lock.json")], `No package-lock.json was written in ${label}.`);
  }

  assert.equal(await setUp(context), null, "The unchanged rerun failed.");
  assert.deepEqual(await lockDigests(rootDir, settings), before, "The unchanged rerun changed a lock file.");

  for (const { directory, label } of boundaries(rootDir, settings).repositories) {
    const status = await capture(directory, "git", ["status", "--porcelain"]);

    assert.equal(status, "", `The unchanged rerun left changes in ${label}.`);
  }
}

/**
 * Set up a fresh site and check everything a fresh setup must leave behind.
 *
 * @param {string} rootDir Site root.
 * @param {Parameters<typeof answersFor>[0]} options The scope answer and the naming style of each starter.
 * @returns {Promise<{answers: object, settings: object}>} The answers and the normalized settings.
 */
async function fresh(rootDir, options) {
  const answers = answersFor(options);
  const { settings } = await install(rootDir, answers);

  await checkBoundaries(rootDir, settings);
  await accept(rootDir, settings);
  await rerunUnchanged(rootDir, answers);

  return { answers, settings };
}

/**
 * Check that each settled conflict left the content its answer chose.
 *
 * @param {string} rootDir Site root.
 * @param {ReturnType<typeof conflictPrompt>["asked"]} asked The questions and their answers.
 * @param {string[]} files The project-relative files that hold the marker before the run.
 * @returns {Promise<void>} Resolves when every check passes.
 */
async function checkDecisions(rootDir, asked, files) {
  assert.ok(asked.length >= 2, `The stage asked about ${asked.length} conflicts, and the case needs at least two.`);
  assert.ok(asked.some((entry) => entry.kept) && asked.some((entry) => !entry.kept), "The answers weren't mixed.");

  for (const file of files) {
    const question = asked.find((entry) => entry.message.includes(file));

    if (!question) continue;

    const name = path.join(rootDir, file);
    const kept = existsSync(name) && (await readFile(name, "utf8")).includes(marker);

    assert.equal(kept, question.kept, `${file} ${question.kept ? "lost" : "kept"} the project's content.`);
  }

  assert.ok(
    files.some((file) => asked.some((entry) => entry.message.includes(file))),
    "No question named a file.",
  );
}

/**
 * Change the environment for the commands the stages start, which inherit it.
 *
 * @param {Record<string, string>} values Variables to set.
 * @returns {() => void} Puts the earlier values back.
 */
function withEnvironment(values) {
  const earlier = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));

  Object.assign(process.env, values);

  return () => {
    for (const [name, value] of Object.entries(earlier)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
}

/**
 * Run the tooling stage while a package manager can't reach its packages.
 *
 * @param {object} context The tooling stage's context from `prepare`.
 * @param {"npm"|"composer"} manager The package manager to cut off.
 * @returns {Promise<Error|null>} The tooling failure, or null when the stage succeeded.
 */
async function setUpOffline(context, manager) {
  const cache = await mkdtemp(path.join(tmpdir(), `devella-contract-${manager}-`));

  // Nothing answers on npm's address, and an empty cache keeps either manager from installing without its source.
  const restore = withEnvironment(
    manager === "npm"
      ? { npm_config_registry: "http://127.0.0.1:9/", npm_config_cache: cache, npm_config_fetch_retries: "0" }
      : { COMPOSER_DISABLE_NETWORK: "1", COMPOSER_CACHE_DIR: cache },
  );

  try {
    return await setUp(context);
  } finally {
    restore();
    await rm(cache, { recursive: true, force: true });
  }
}

/**
 * Check that a run reported a failed install and how to retry it, without a Configra command.
 *
 * @param {Error|null} failure What the tooling stage reported.
 * @param {string} install How the message names the install, such as `npm install`.
 * @returns {void}
 */
function checkDependencyFailure(failure, install) {
  assert.equal(failure?.kind, "dependencies", `The failed ${install} wasn't reported as a dependency failure.`);
  assert.ok(failure.message.includes(`the ${install} failed.`), failure.message);
  assert.match(failure.message, /Rerun `devella install`/);
  assert.doesNotMatch(failure.message, /configra (?:init|update)/);
}

/**
 * Rerun after an install at the site root failed, past the lock it left out of date, and check the repaired lock.
 *
 * @param {string} rootDir Site root.
 * @param {object} answers The answers of the first run.
 * @param {{wordpress: string}} before What the lock held before the tooling stage.
 * @returns {Promise<void>} Resolves when every check passes.
 */
async function recoverLock(rootDir, answers, before) {
  // The rerun's Composer stage finds a lock without the tools Configra added to composer.json.
  const { settings, warnings } = await install(rootDir, answers);
  const after = await lockedPackages(rootDir);
  const tools = Object.keys((await readJson(rootDir, "composer.json"))["require-dev"] ?? {});

  assert.ok(
    warnings.some((warning) => warning.includes("composer.lock is out of date")),
    "No outdated-lock warning.",
  );
  assert.equal(after.wordpress, before.wordpress, "The locked WordPress release changed.");
  assert.ok(tools.length > 1, "Configra added no Composer tool.");
  assert.deepEqual(
    tools.filter((name) => !after.names.includes(name)),
    [],
    "composer.lock lacks a tool.",
  );
  await checkBoundaries(rootDir, settings);
  await accept(rootDir, settings);
}

/**
 * Fail a child's own Composer install, then rerun. The site's lock isn't part of it.
 *
 * @param {string} rootDir Site root.
 * @param {string} scope The scope answer, which gives the plugin tooling of its own.
 * @param {string} label How the message names the install.
 * @returns {Promise<void>} Resolves when every check passes.
 */
async function recoverChild(rootDir, scope, label) {
  const answers = answersFor({ scope, plugin: "prefix" });
  const { context } = await prepare(rootDir, answers);

  checkDependencyFailure(await setUpOffline(context, "composer"), label);
  const { settings, warnings } = await install(rootDir, answers);

  assert.ok(
    !warnings.some((warning) => warning.includes("composer.lock is out of date")),
    "The site's lock was touched.",
  );
  await checkBoundaries(rootDir, settings);
  await accept(rootDir, settings);
}

/**
 * Find a child's project-relative path.
 *
 * @param {object} settings Normalized settings.
 * @param {"theme"|"plugin"} kind Custom directory type.
 * @returns {string} The child's path.
 */
const childPath = (settings, kind) => childrenOf(settings).find((child) => child.kind === kind).path;

/**
 * Check that the warnings of a run hold a text.
 *
 * @param {string[]} warnings The warnings the run showed.
 * @param {string} text Text one of them must hold.
 * @returns {void}
 */
function assertWarned(warnings, text) {
  assert.ok(
    warnings.some((warning) => warning.includes(text)),
    `No warning says "${text}".`,
  );
}

/**
 * Commit what a move left in the site's repository, after the command its warning names.
 *
 * @param {string} rootDir Site root.
 * @param {string[]} children The moved children's paths.
 * @param {string[]} warnings The warnings the move showed.
 * @returns {Promise<void>} Resolves once the site's repository no longer tracks the children.
 */
async function untrack(rootDir, children, warnings) {
  for (const child of children) {
    assertWarned(warnings, `git rm -r --cached ${child}`);
    assert.equal(await run("git", ["rm", "-r", "--quiet", "--cached", child], { cwd: rootDir }), 0);
  }
}

/**
 * Read the WordPress release a site's `composer.lock` holds.
 *
 * @param {string} rootDir Site root.
 * @returns {Promise<{wordpress: string, names: string[]}>} The locked WordPress release, and every locked package name.
 */
async function lockedPackages(rootDir) {
  const lock = await readJson(rootDir, "composer.lock");
  const packages = [...(lock.packages ?? []), ...(lock["packages-dev"] ?? [])];

  return {
    wordpress: packages.find((entry) => entry.name === "roots/wordpress")?.version,
    names: packages.map((entry) => entry.name),
  };
}

const both = { theme: "namespace", plugin: "prefix" };
const swapped = { theme: "prefix", plugin: "namespace" };

/** Each case, named for the scope row or the situation it covers. */
const cases = {
  "site-without-children": (rootDir) => fresh(rootDir, { scope: scopes.site }),

  /** The Site scope, then edits by hand to two files Configra wrote, which the rerun asks about. */
  async site(rootDir) {
    const { answers } = await fresh(rootDir, { scope: scopes.site, ...both });
    const edited = [".configra/prettier.mjs", ".editorconfig"];

    for (const file of edited) {
      const name = path.join(rootDir, file);

      await writeFile(name, `${await readFile(name, "utf8")}\n${file.endsWith(".mjs") ? "//" : "#"} ${marker}\n`);
    }

    const { prompt, asked } = conflictPrompt([".editorconfig"]);

    await install(rootDir, answers, prompt);
    await checkDecisions(rootDir, asked, edited);
  },

  "site-styles-swapped": (rootDir) => fresh(rootDir, { scope: scopes.site, ...swapped }),
  "child-local": (rootDir) => fresh(rootDir, { scope: scopes.childLocal, ...both }),
  "child-local-styles-swapped": (rootDir) => fresh(rootDir, { scope: scopes.childLocal, ...swapped }),
  "standalone-theme": (rootDir) => fresh(rootDir, { scope: scopes.theme, theme: "namespace" }),
  "standalone-plugin": (rootDir) => fresh(rootDir, { scope: scopes.plugin, plugin: "prefix" }),
  "standalone-theme-and-plugin": (rootDir) => fresh(rootDir, { scope: scopes.both, ...both }),
  "standalone-styles-swapped": (rootDir) => fresh(rootDir, { scope: scopes.both, ...swapped }),

  /** A standalone theme beside a plugin that stays the site's: one run for the site and one for the theme. */
  mixed: (rootDir) => fresh(rootDir, { scope: scopes.theme, ...both }),

  /** Files that exist before the first setup, which the stage asks about. */
  async "init-conflict"(rootDir) {
    const { context } = await prepare(rootDir, answersFor({ scope: scopes.site }));

    const existing = {
      ".editorconfig": `# ${marker}\nroot = true\n`,
      ".prettierrc.json": `{ "semi": false, "$comment": "${marker}" }\n`,
      "package.json": `${JSON.stringify({ private: true, scripts: { lint: `echo ${marker}` } }, null, 2)}\n`,
    };

    for (const [file, content] of Object.entries(existing)) await writeFile(path.join(rootDir, file), content);

    const { prompt, asked } = conflictPrompt([".editorconfig"]);

    assert.equal(await setUp(context, prompt), null, "The tooling stage failed after the conflicts were settled.");
    await checkDecisions(rootDir, asked, Object.keys(existing));
    assert.ok(existsSync(path.join(rootDir, ".configra/config.json")), "The site has no saved selections.");
  },

  /** A kept competing configuration, which Configra refuses because the tool wouldn't load its settings. */
  async "competing-retained"(rootDir) {
    const { context, reporter } = await prepare(rootDir, answersFor({ scope: scopes.site }));

    await writeFile(path.join(rootDir, ".prettierrc.json"), '{ "semi": false }\n');
    const { prompt, asked } = conflictPrompt([".prettierrc.json"]);
    const failure = await setUp(context, prompt);

    assert.equal(failure?.kind, "failed", "The kept configuration wasn't reported as a tooling failure.");
    assert.equal(asked.length, 1, "The stage asked again.");
    assert.ok(
      reporter.errors.some((message) => message.includes(".prettierrc.json")),
      "No error names the configuration.",
    );
    assert.ok(!existsSync(path.join(rootDir, ".configra")), "Configra wrote files.");
  },

  /** npm fails in a run that changed composer.json, so Composer never ran and the site's lock is out of date. */
  async "npm-failure"(rootDir) {
    const answers = answersFor({ scope: scopes.site, plugin: "prefix" });
    const { context } = await prepare(rootDir, answers);
    const before = await lockedPackages(rootDir);

    checkDependencyFailure(await setUpOffline(context, "npm"), "npm install");
    await recoverLock(rootDir, answers, before);
  },

  /** Composer can't reach its repository on the first run, and the rerun continues past the outdated lock. */
  async "composer-failure"(rootDir) {
    const answers = answersFor({ scope: scopes.site, plugin: "prefix" });
    const { context } = await prepare(rootDir, answers);
    const before = await lockedPackages(rootDir);

    checkDependencyFailure(await setUpOffline(context, "composer"), "Composer install");
    await recoverLock(rootDir, answers, before);
  },

  /** A child's own Composer fails, which leaves the site's lock alone. */
  "child-local-composer-failure": (rootDir) =>
    recoverChild(rootDir, scopes.childLocal, "Composer install in wp-content/plugins/check-plugin"),
  "standalone-composer-failure": (rootDir) => recoverChild(rootDir, scopes.plugin, "Composer install"),

  /** A plugin that the site checked becomes a standalone project on a rerun, and the theme stays. */
  async "site-to-standalone"(rootDir) {
    const first = await install(rootDir, answersFor({ scope: scopes.site, ...both }));

    await accept(rootDir, first.settings);
    const { settings, warnings } = await install(rootDir, answersFor({ scope: scopes.plugin, ...both }));
    const plugin = childPath(settings, "plugin");

    assertWarned(warnings, `${plugin} becomes a standalone project`);
    await checkBoundaries(rootDir, settings);

    // The site's repository still tracks the plugin's files until the user runs the command the warning names.
    await untrack(rootDir, [plugin], warnings);
    await accept(rootDir, settings);
  },

  /** The scope moves from Site to child-local tooling and back, which changes the layout of the saved selections. */
  async "site-to-child-local-and-back"(rootDir) {
    const first = await install(rootDir, answersFor({ scope: scopes.site, ...both }));

    await accept(rootDir, first.settings);
    const nested = await install(rootDir, answersFor({ scope: scopes.childLocal, ...both }));

    await checkBoundaries(rootDir, nested.settings);
    await accept(rootDir, nested.settings);
    const back = await install(rootDir, answersFor({ scope: scopes.site, ...both }));
    const saved = await readJson(rootDir, ".configra/config.json");
    const children = childrenOf(back.settings);

    assert.ok(!Object.hasOwn(saved, "layout"), "The saved selections still name a layout.");
    assert.equal((await readJson(rootDir, "devella-config.json")).tooling.applied["."].scope, scopes.site);

    // Configra keeps each child's overrides for a switch back, and names each directory that lost its tooling.
    for (const { path: child, kind } of children) {
      assert.equal(saved.overrides?.[child]?.project, `wordpress-${kind}`, `The saved preset of ${child}`);
      assertWarned(back.warnings, `${child} no longer has its own tooling`);
      assertWarned(back.warnings, `${child}/vendor/`);
      assert.ok(!existsSync(path.join(rootDir, child, ".configra/eslint.mjs")), `${child} kept its tooling.`);
    }

    // Besides the PHP tooling the root gains under .configra/, nothing but each child's vendor/ becomes visible, and
    // what Configra says to delete is all that stands between the switch and passing checks.
    const untracked = await capture(rootDir, "git", ["ls-files", "--others", "--exclude-standard", "--directory"]);

    assert.deepEqual(
      untracked
        .split("\n")
        .filter((file) => file && !file.startsWith(".configra/"))
        .sort(),
      children.map(({ path: child }) => `${child}/vendor/`).sort(),
      "The site's repository sees other new files.",
    );

    for (const { path: child } of children) {
      const entries = back.warnings.map((warning) => warning.match(/\((\S+)\)$/)?.[1]);
      const leftovers = [
        "package.json",
        "package-lock.json",
        "composer.json",
        "composer.lock",
        "node_modules",
        "vendor",
      ];

      for (const file of [
        ...entries.filter((entry) => entry?.startsWith(`${child}/`)),
        ...leftovers.map((name) => `${child}/${name}`),
      ]) {
        await rm(path.join(rootDir, file), { recursive: true, force: true });
      }
    }

    await checkBoundaries(rootDir, back.settings);
    await accept(rootDir, back.settings);
  },

  /** A plugin with child-local tooling becomes a standalone project, and the theme goes back to the site's tooling. */
  async "child-local-to-standalone"(rootDir) {
    const first = await install(rootDir, answersFor({ scope: scopes.childLocal, ...both }));

    await accept(rootDir, first.settings);
    const { prompt, asked } = conflictPrompt();
    const { settings, warnings } = await install(rootDir, answersFor({ scope: scopes.plugin, ...both }), prompt);
    const [theme, plugin] = ["theme", "plugin"].map((kind) => childPath(settings, kind));
    const saved = await readJson(rootDir, ".configra/config.json");

    assert.deepEqual(asked, [], "The move asked about files nobody edited.");
    assert.ok(!Object.hasOwn(saved, "layout"), "The saved selections still name a layout.");
    assert.deepEqual(saved.packages, [theme]);
    assertWarned(warnings, `${plugin} no longer has its own tooling`);
    assertWarned(warnings, `${theme}/vendor/`);
    assert.ok(!warnings.some((warning) => warning.includes(`${plugin}/vendor/`)), "The notice names the moved child.");
    assert.ok(existsSync(path.join(rootDir, plugin, ".git/hooks/pre-commit")), `${plugin} has no hooks.`);
    await untrack(rootDir, [plugin], warnings);

    // The moved plugin's checks pass with the files it kept.
    for (const script of ["lint", "format:check"]) {
      const code = await run("npm", ["run", "--silent", script], { cwd: path.join(rootDir, plugin) });

      assert.equal(code, 0, `npm run ${script} in ${plugin}`);
    }
  },

  /** Both children leave child-local tooling, so the site keeps its tooling without a child. */
  async "child-local-to-both-standalone"(rootDir) {
    const first = await install(rootDir, answersFor({ scope: scopes.childLocal, ...both }));

    await accept(rootDir, first.settings);
    const { settings, warnings } = await install(rootDir, answersFor({ scope: scopes.both, ...both }));
    const children = childrenOf(settings).map((child) => child.path);
    const saved = await readJson(rootDir, ".configra/config.json");

    assert.ok(!Object.hasOwn(saved, "layout"), "The saved selections still name a layout.");
    assert.deepEqual(saved.packages ?? [], []);
    await untrack(rootDir, children, warnings);

    for (const child of children) {
      for (const script of ["lint", "format:check"]) {
        const code = await run("npm", ["run", "--silent", script], { cwd: path.join(rootDir, child) });

        assert.equal(code, 0, `npm run ${script} in ${child}`);
      }
    }

    assert.equal(await run("npm", ["run", "--silent", "lint"], { cwd: rootDir }), 0, "npm run lint in the site root");
  },

  /** A standalone child stays one after a move back to the site and to the other standalone answer. */
  async "standalone-stays"(rootDir) {
    const first = await install(rootDir, answersFor({ scope: scopes.plugin, ...both }));
    const [theme, plugin] = ["theme", "plugin"].map((kind) => childPath(first.settings, kind));
    const before = await readFile(path.join(rootDir, plugin, ".configra/config.json"), "utf8");

    for (const scope of [scopes.site, scopes.childLocal, scopes.theme]) {
      const { warnings } = await install(rootDir, answersFor({ scope, ...both }));

      assertWarned(warnings, `${plugin} is a standalone project`);
      assert.equal(await readFile(path.join(rootDir, plugin, ".configra/config.json"), "utf8"), before);

      for (const child of scope === scopes.theme ? [theme, plugin] : [plugin]) {
        assert.ok(existsSync(path.join(rootDir, child, ".git")), `${child} has no repository.`);
        const ignored = await run("git", ["check-ignore", "-q", "--no-index", `${child}/x.php`], { cwd: rootDir });

        assert.equal(ignored, 0, `The site's .gitignore doesn't ignore ${child} in ${scope}.`);
      }
    }
  },

  /** A child added on a rerun joins the site, and one that Devella no longer creates leaves it. */
  async "add-and-remove-child"(rootDir) {
    await install(rootDir, answersFor({ scope: scopes.site, theme: "namespace" }));
    const added = await install(rootDir, answersFor({ scope: scopes.site, ...both }));

    await checkBoundaries(rootDir, added.settings);
    await accept(rootDir, added.settings);
    const removed = await install(rootDir, answersFor({ scope: scopes.site, plugin: "prefix" }));

    await checkBoundaries(rootDir, removed.settings);
    assert.ok(
      existsSync(path.join(rootDir, childPath(added.settings, "theme"), "style.css")),
      "The theme was deleted.",
    );
  },

  /** A nested child's header is read on every run, so its new PHP target differs from the site's saved one. */
  async "child-local-header"(rootDir) {
    const answers = answersFor({ scope: scopes.childLocal, ...both });
    const { settings } = await install(rootDir, answers);
    const { path: plugin, textDomain } = childrenOf(settings).find((child) => child.kind === "plugin");
    const header = path.join(rootDir, plugin, `${textDomain}.php`);
    const neon = path.join(rootDir, plugin, ".configra/phpstan.neon");
    const target = async () => (await readFile(neon, "utf8")).match(/phpVersion: (\d+)/)?.[1];
    const site = (await readJson(rootDir, ".configra/config.json")).php.targetVersion;
    const source = await readFile(header, "utf8");

    assert.equal(await target(), "80400");
    assert.match(source, /Requires PHP:\s+8\.4/);
    await writeFile(header, source.replace(/(Requires PHP:\s+)8\.4/, "$18.5"));
    await install(rootDir, answers);
    assert.equal(await target(), "80500", "The plugin's target didn't follow its header.");
    assert.equal((await readJson(rootDir, ".configra/config.json")).php.targetVersion, site);
  },

  /** Turning tooling off leaves every file, and turning it on again is an unchanged rerun. */
  async "tooling-off-and-on"(rootDir) {
    const answers = answersFor({ scope: scopes.plugin, ...both });
    const { settings } = await install(rootDir, answers);

    await accept(rootDir, settings);
    await install(rootDir, { ...answers, tooling: { enabled: false } });
    await rerunUnchanged(rootDir, answers);
  },
};

/**
 * Build one case's site, run it, and remove the site.
 *
 * @param {string} name Case name.
 * @param {boolean} keep Whether to leave the site in place.
 * @returns {Promise<string|null>} What went wrong, or null when the case passes.
 */
async function runCase(name, keep) {
  const rootDir = await realpath(await mkdtemp(path.join(tmpdir(), `devella-contract-${name}-`)));

  try {
    await cases[name](rootDir);

    return null;
  } catch (error) {
    return error.stack ?? String(error);
  } finally {
    if (keep) console.log(`  Kept ${rootDir}`);
    else await rm(rootDir, { recursive: true, force: true });
  }
}

const requested = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const unknown = requested.filter((name) => !Object.hasOwn(cases, name));

if (unknown.length) {
  console.error(`Unknown case ${unknown.join(", ")}. Use ${Object.keys(cases).join(", ")}.`);
  process.exit(1);
}

try {
  const { findConfigra } = await loadDevella("src/install/integrations/configra.js");
  const configra = findConfigra();

  if (!configra) throw new Error(`The Devella installed in ${consumerDirectory()} doesn't find Configra.`);

  tooling = await loadDevella("src/install/tooling.js");
  console.log(`Contract test with Configra ${configra.version}, installed in ${consumerDirectory()}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const failures = [];

for (const name of Object.keys(cases).filter((entry) => !requested.length || requested.includes(entry))) {
  console.log(`\nCase ${name}`);
  const problem = await runCase(name, process.argv.includes("--keep"));

  if (problem) {
    console.log(`  FAILED: ${problem}`);
    failures.push(name);
  } else {
    console.log("  Passed");
  }
}

if (failures.length) {
  console.error(`\nContract test failed: ${failures.join(", ")}.`);
  process.exit(1);
}

console.log("\nContract test passed.");
