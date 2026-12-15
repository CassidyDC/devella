/**
 * Fixture Capture
 * @file Record the JSON documents a real Configra prints, for the unit tests' fake command runner.
 *
 * Each scenario builds the site `devella install` creates, without Docker, runs the Configra installed beside
 * the packed Devella the way the tooling stage runs it, and records the one document it prints. The scenarios
 * cover a first setup and reruns for every tooling scope, conflicts and their decisions, failed installs and
 * their retries, and the errors Devella handles by their code. The script also copies Configra's published
 * schemas, so the unit tests can validate the documents and the selections Devella writes.
 *
 * The capture runs Configra for real, which installs npm and Composer packages, so it runs only in the Ubuntu
 * guest of `npm run test:vm -- --configra <checkout> --only capture`. The share is read-only, so the script
 * writes one bundle in the guest, and the VM script reads it out and writes the files under
 * `tests/fixtures/configra/` on the Mac, with the Configra commit they came from.
 */

import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { findConfigra, run, runConfigra } from "./lib/guest.js";
import { childrenOf, prepareSite, siteAnswers, siteSelections, standaloneSelections } from "./lib/site.js";

/** Where the sites are built. A fixed place keeps the paths inside the documents the same from capture to capture. */
const sitesDirectory = path.join(homedir(), "capture-sites");

/** Where the bundle is written for the VM script to read out. */
const bundleFile = path.join(homedir(), "capture", "bundle.json");

/** The flags the tooling stage passes on every run for a target that is a Git repository root. */
const everyRun = ["--install", "--install-hooks"];

/** The captured documents, by fixture file name. */
const files = {};

/** The command behind each document, with the target and selections paths replaced by placeholders. */
const commands = {};

/** What a scenario didn't produce as intended. A capture with any of these fails, so no misleading fixture is committed. */
const unexpected = [];

let selectionsDirectory;

/**
 * Run Configra and record the document it prints.
 *
 * @param {string} name Fixture name without its extension.
 * @param {string} cwd Target directory.
 * @param {string[]} args Arguments after `--cwd <target>`.
 * @param {{env?: NodeJS.ProcessEnv, expect?: (document: object, exitCode: number) => boolean}} [options={}] Environment for the run, and what the document must show.
 * @returns {Promise<object>} The document.
 * @throws {Error} If Configra printed no JSON document.
 */
async function record(name, cwd, args, { env, expect } = {}) {
  const [command, ...rest] = args;
  const { exitCode, stdout, document } = await runConfigra([command, "--cwd", cwd, ...rest], { cwd, env });

  if (!document) throw new Error(`${name}: Configra printed no JSON document (exit ${exitCode}): ${stdout}`);

  const codes = document.diagnostics.map((diagnostic) => diagnostic.code);
  const phases = (document.phases ?? []).map((phase) => `${phase.manager ?? phase.phase}:${phase.status}`);

  console.log(
    `  ${name}: exit ${exitCode}, status ${document.status}, ${document.conflicts.length} conflicts, phases [${phases.join(", ")}], diagnostics [${codes.join(", ")}]`,
  );

  for (const conflict of document.conflicts) {
    console.log(
      `    conflict ${conflict.id} (${conflict.kind}), options [${conflict.options.join(", ")}], decision ${conflict.decision ?? "none"}: ${conflict.message}`,
    );
  }

  for (const diagnostic of document.diagnostics) {
    console.log(`    ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message.slice(0, 300)}`);
  }

  for (const phase of document.phases ?? []) {
    if (phase.message) console.log(`    phase ${phase.manager ?? phase.phase}: ${phase.message.slice(0, 300)}`);
  }

  if (document.exitCode !== exitCode)
    unexpected.push(`${name}: exited with ${exitCode} but reports ${document.exitCode}.`);

  if (expect && !expect(document, exitCode))
    unexpected.push(`${name}: the document doesn't show what the scenario is for.`);

  files[`${name}.json`] = document;

  commands[name] = {
    args: [
      command,
      "--cwd",
      "<target>",
      ...rest.map((arg) => (arg.startsWith(selectionsDirectory) ? "<selections>" : arg)),
      "--json",
    ],
    exitCode,
  };

  return document;
}

/**
 * Write selections to a file for `--config`.
 *
 * @param {object} selections Configra config document.
 * @returns {Promise<string>} The file's path.
 */
async function selectionsFile(selections) {
  const file = path.join(selectionsDirectory, "selections.json");

  await writeFile(file, JSON.stringify(selections, null, 2));

  return file;
}

/**
 * Build a site in its own directory.
 *
 * @param {string} name Directory name.
 * @param {{theme?: string|null, plugin?: string|null}} [styles={}] Naming style of each starter.
 * @returns {Promise<{rootDir: string, children: ReturnType<typeof childrenOf>}>} The site and its children.
 */
async function site(name, styles = {}) {
  const rootDir = path.join(sitesDirectory, name);

  await mkdir(rootDir, { recursive: true });
  const { settings } = await prepareSite(rootDir, siteAnswers(styles));

  return { rootDir, children: childrenOf(settings) };
}

/**
 * Build one `--decision` pair for each undecided conflict: keep the named ones, and apply Configra's change to the rest.
 *
 * @param {object} document A document that lists conflicts.
 * @param {string[]} retained IDs of the conflicts whose project content is kept.
 * @returns {string[]} Arguments for Configra.
 * @throws {Error} If the document doesn't list a named conflict as undecided.
 */
function decisionsFor(document, retained) {
  const ids = document.conflicts.filter((conflict) => conflict.decision === undefined).map((conflict) => conflict.id);
  const missing = retained.filter((id) => !ids.includes(id));

  if (missing.length) throw new Error(`No undecided conflict ${missing.join(", ")} among ${ids.join(", ")}.`);

  return ids.flatMap((id) => ["--decision", `${id}=${retained.includes(id) ? "retain" : "replace"}`]);
}

/**
 * Read a site's saved selections.
 *
 * @param {string} rootDir Site root.
 * @returns {Promise<object>} Configra's saved config document.
 */
async function savedSelections(rootDir) {
  return JSON.parse(await readFile(path.join(rootDir, ".configra/config.json"), "utf8"));
}

/**
 * Take a package out of saved selections the way Devella's merge does when its child leaves the site's tooling.
 *
 * @param {object} saved Saved selections, which this changes.
 * @param {string} child The child's project-relative path.
 * @returns {object} The same selections without the child.
 */
function withoutChild(saved, child) {
  saved.packages = saved.packages.filter((entry) => entry !== child);
  delete saved.wordpress.packages[child];

  if (Object.keys(saved.overrides?.[child] ?? {}).every((key) => key === "project")) delete saved.overrides?.[child];

  return saved;
}

/**
 * Set up a nested site with both children, which each nested scenario starts from.
 *
 * @param {string} name Directory name.
 * @param {string|null} fixture Fixture name of the first setup, or null to leave it unrecorded.
 * @returns {Promise<{rootDir: string, theme: object, plugin: object}>} The site and its children.
 * @throws {Error} If an unrecorded setup fails.
 */
async function nestedSite(name, fixture = null) {
  const { rootDir, children } = await site(name, { theme: "namespace", plugin: "prefix" });
  const args = ["init", "--config", await selectionsFile(siteSelections(children, "nested")), ...everyRun];

  if (fixture) await record(fixture, rootDir, args, { expect: succeeded });
  else {
    const [command, ...rest] = args;
    const { exitCode, stdout } = await runConfigra([command, "--cwd", rootDir, ...rest], { cwd: rootDir });

    if (exitCode !== 0) throw new Error(`The nested setup exited with ${exitCode}: ${stdout}`);
  }

  return {
    rootDir,
    theme: children.find((child) => child.kind === "theme"),
    plugin: children.find((child) => child.kind === "plugin"),
  };
}

/**
 * Check that a document reports a diagnostic code.
 *
 * @param {string} code Diagnostic code.
 * @returns {(document: object) => boolean} The check.
 */
const reports = (code) => (document) => document.diagnostics.some((diagnostic) => diagnostic.code === code);

/**
 * Check that a document reports a failed phase.
 *
 * @param {string} phase Phase name.
 * @param {string} [manager] Package manager of an install phase.
 * @returns {(document: object) => boolean} The check.
 */
const failed = (phase, manager) => (document) =>
  (document.phases ?? []).some(
    (entry) => entry.phase === phase && entry.status === "failed" && (!manager || entry.manager === manager),
  );

/** A run that succeeded and has no undecided conflict. */
const succeeded = (document, exitCode) =>
  exitCode === 0 && document.conflicts.every((conflict) => conflict.decision !== undefined);

/** Each scenario, named for what it captures. They run in order and don't depend on each other. */
const scenarios = {
  /** The version document that preflight reads. */
  async version() {
    const { document } = await runConfigra(["--version"], { cwd: homedir() });

    console.log(`  version: ${JSON.stringify(document)}`);

    if (document?.version !== 1 || !document.minimums)
      unexpected.push("version: not a version 1 document with minimums.");

    files["version.json"] = document;
    commands.version = { args: ["--version", "--json"], exitCode: 0 };
  },

  /** A site with both children: the first setup, reruns, a conflict on `update`, a merge, and a newer state. */
  async site() {
    const { rootDir, children } = await site("site", { theme: "namespace", plugin: "prefix" });

    await record(
      "init-site",
      rootDir,
      ["init", "--config", await selectionsFile(siteSelections(children)), ...everyRun],
      {
        expect: succeeded,
      },
    );

    await record("update-unchanged", rootDir, ["update", ...everyRun], { expect: succeeded });

    // Edits by hand to two files Configra wrote, which the next run finds.
    await appendFile(path.join(rootDir, ".configra/prettier.mjs"), "\n// Edited by hand.\n");
    await appendFile(path.join(rootDir, ".editorconfig"), "\n# Edited by hand.\n");

    const conflicts = await record("update-conflict", rootDir, ["update", ...everyRun], {
      expect: (document, exitCode) =>
        exitCode === 2 && document.conflicts.length > 0 && reports("APPLY_CONFLICTS_UNRESOLVED")(document),
    });

    await record(
      "update-conflict-decided",
      rootDir,
      ["update", ...everyRun, ...decisionsFor(conflicts, [".editorconfig"])],
      { expect: succeeded },
    );

    await record("decision-unknown", rootDir, ["update", ...everyRun, "--decision", "no-such-file=retain"], {
      expect: (document, exitCode) => exitCode === 1 && reports("PLAN_DECISION_UNKNOWN")(document),
    });

    // Devella's merge: the plugin leaves the site's selections and the commit-message mode changes.
    const plugin = children.find((child) => child.kind === "plugin").path;
    const saved = { ...withoutChild(await savedSelections(rootDir), plugin), commitMessages: "conventional" };

    await record("update-merged", rootDir, ["update", "--config", await selectionsFile(saved), ...everyRun], {
      expect: succeeded,
    });

    // Only Configra reads its state. The capture changes the release stamp to stand in for a newer release.
    const stateFile = path.join(rootDir, ".configra/state.json");
    const state = JSON.parse(await readFile(stateFile, "utf8"));

    await writeFile(stateFile, JSON.stringify({ ...state, configraVersion: "99.0.0" }, null, 2));

    await record("state-newer", rootDir, ["update", ...everyRun], {
      expect: (document, exitCode) => exitCode === 1 && reports("STATE_VERSION_NEWER")(document),
    });
  },

  /** A site without children, whose PHP tools have nothing to check. */
  async siteWithoutChildren() {
    const { rootDir, children } = await site("site-without-children");

    await record(
      "init-site-without-children",
      rootDir,
      ["init", "--config", await selectionsFile(siteSelections(children)), ...everyRun],
      {
        expect: (document, exitCode) =>
          succeeded(document, exitCode) && reports("SELECTION_TOOL_NOTHING_TO_CHECK")(document),
      },
    );
  },

  /** Files that exist before the first setup, which Configra asks about. */
  async initConflict() {
    const { rootDir, children } = await site("init-conflict");

    await writeFile(path.join(rootDir, ".editorconfig"), "root = true\n\n[*]\nindent_style = space\nindent_size = 2\n");
    await writeFile(path.join(rootDir, ".prettierrc.json"), '{ "semi": false }\n');
    await writeFile(
      path.join(rootDir, "package.json"),
      `${JSON.stringify({ private: true, scripts: { lint: "eslint ." } }, null, 2)}\n`,
    );
    const args = ["init", "--config", await selectionsFile(siteSelections(children)), ...everyRun];

    const conflicts = await record("init-conflict", rootDir, args, {
      expect: (document, exitCode) =>
        exitCode === 2 && document.conflicts.length > 1 && reports("APPLY_CONFLICTS_UNRESOLVED")(document),
    });

    await record("init-conflict-decided", rootDir, [...args, ...decisionsFor(conflicts, [".editorconfig"])], {
      expect: succeeded,
    });
  },

  /** A project's own configuration that a tool would read instead of Configra's, kept, which stops the run. */
  async competingRetained() {
    const { rootDir, children } = await site("competing-retained");

    await writeFile(path.join(rootDir, ".prettierrc.json"), '{ "semi": false }\n');
    const args = ["init", "--config", await selectionsFile(siteSelections(children)), ...everyRun];

    const conflicts = await record("competing-conflict", rootDir, args, {
      expect: (document, exitCode) => exitCode === 2 && document.conflicts.length === 1,
    });

    await record("competing-retained", rootDir, [...args, ...decisionsFor(conflicts, [".prettierrc.json"])], {
      expect: (document, exitCode) => exitCode === 1 && reports("PLAN_RETAINED_CONFIG_INCOMPATIBLE")(document),
    });
  },

  /** npm can't reach its registry, then a rerun that can. */
  async npmFailure() {
    const { rootDir, children } = await site("npm-failure");
    const cache = await mkdtemp(path.join(tmpdir(), "devella-capture-npm-"));

    const env = {
      ...process.env,
      npm_config_registry: "http://127.0.0.1:9/",
      npm_config_cache: cache,
      npm_config_fetch_retries: "0",
    };

    await record(
      "install-failed-npm",
      rootDir,
      ["init", "--config", await selectionsFile(siteSelections(children)), ...everyRun],
      {
        env,
        expect: failed("install", "npm"),
      },
    );

    await rm(cache, { recursive: true, force: true });
    await record("update-after-failed-npm", rootDir, ["update", ...everyRun], { expect: succeeded });
  },

  /** Composer can't reach its repository, then a rerun that can. */
  async composerFailure() {
    const { rootDir, children } = await site("composer-failure", { plugin: "prefix" });
    const cache = await mkdtemp(path.join(tmpdir(), "devella-capture-composer-"));
    const env = { ...process.env, COMPOSER_DISABLE_NETWORK: "1", COMPOSER_CACHE_DIR: cache };

    await record(
      "install-failed-composer",
      rootDir,
      ["init", "--config", await selectionsFile(siteSelections(children)), ...everyRun],
      { env, expect: failed("install", "composer") },
    );

    await rm(cache, { recursive: true, force: true });

    // Devella's Composer stage runs this on the next install. It must stop with 4, an outdated lock.
    const code = await run("composer", ["install", "--no-interaction"], { cwd: rootDir });

    console.log(`  composer install after the failed tooling install exited with ${code}`);

    if (code !== 4) unexpected.push(`composer-failure: composer install exited with ${code}, not 4.`);

    await record("update-after-failed-composer", rootDir, ["update", ...everyRun], { expect: succeeded });
  },

  /** Another hook manager's `core.hooksPath`, which stops hook activation. */
  async hooksFailure() {
    const { rootDir, children } = await site("hooks-failure");

    await run("git", ["config", "core.hooksPath", ".husky"], { cwd: rootDir });

    await record(
      "hooks-blocked",
      rootDir,
      ["init", "--config", await selectionsFile(siteSelections(children)), ...everyRun],
      {
        expect: (document, exitCode) => exitCode !== 0,
      },
    );
  },

  /** Each child as a project of its own, with its own repository. */
  async standalone() {
    const { rootDir, children } = await site("standalone", { theme: "namespace", plugin: "prefix" });

    for (const child of children) {
      const cwd = path.join(rootDir, child.path);

      await run("git", ["init", "--quiet"], { cwd });

      await record(
        `init-standalone-${child.kind}`,
        cwd,
        ["init", "--config", await selectionsFile(standaloneSelections(child)), ...everyRun],
        {
          expect: succeeded,
        },
      );
    }
  },

  /** Child-local tooling in the nested layout, then the switch back to the site's root tooling. */
  async nested() {
    const { rootDir } = await nestedSite("nested", "init-nested");

    await record("update-nested-unchanged", rootDir, ["update", ...everyRun], { expect: succeeded });
    const saved = await savedSelections(rootDir);

    delete saved.layout;

    await record("update-nested-to-single", rootDir, ["update", "--config", await selectionsFile(saved), ...everyRun], {
      expect: (document, exitCode) =>
        succeeded(document, exitCode) && reports("PLAN_PACKAGE_TOOLING_REMOVED")(document),
    });
  },

  /** The switch back when files and fields it removes were edited, some kept and some removed. */
  async nestedRemovalConflict() {
    const { rootDir, theme, plugin } = await nestedSite("nested-removal-conflict");
    const manifestFile = path.join(rootDir, plugin.path, "package.json");
    const manifest = JSON.parse(await readFile(manifestFile, "utf8"));

    manifest.scripts.lint = "echo Edited by hand";
    await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    await appendFile(path.join(rootDir, plugin.path, ".configra/eslint.mjs"), "\n// Edited by hand.\n");
    await appendFile(path.join(rootDir, theme.path, ".configra/eslint.mjs"), "\n// Edited by hand.\n");
    const saved = await savedSelections(rootDir);

    delete saved.layout;
    const args = ["update", "--config", await selectionsFile(saved), ...everyRun];

    const conflicts = await record("nested-removal-conflict", rootDir, args, {
      expect: (document, exitCode) => exitCode === 2 && document.conflicts.length === 3,
    });

    await record(
      "nested-removal-decided",
      rootDir,
      [...args, ...decisionsFor(conflicts, [`${theme.path}/.configra/eslint.mjs`])],
      { expect: succeeded },
    );
  },

  /** A child that leaves the nested layout and then becomes a project of its own, in the order Devella runs it. */
  async nestedChildMoved() {
    const { rootDir, plugin } = await nestedSite("nested-child-moved");
    const saved = withoutChild(await savedSelections(rootDir), plugin.path);
    const cwd = path.join(rootDir, plugin.path);

    delete saved.layout;

    await record(
      "update-nested-child-moved",
      rootDir,
      ["update", "--config", await selectionsFile(saved), ...everyRun],
      {
        expect: (document, exitCode) =>
          succeeded(document, exitCode) && reports("PLAN_PACKAGE_TOOLING_REMOVED")(document),
      },
    );

    await run("git", ["init", "--quiet"], { cwd });

    await record(
      "init-moved-child",
      cwd,
      ["init", "--config", await selectionsFile(standaloneSelections(plugin)), ...everyRun],
      // The files the nested setup left are adopted or raised as conflicts. The document shows which.
      { expect: (document, exitCode) => exitCode === 0 || exitCode === 2 },
    );
  },

  /** The other order: the child has its repository before the site's update removes its tooling, which Configra refuses. */
  async nestedChildRepositoryFirst() {
    const { rootDir, plugin } = await nestedSite("nested-child-repository-first");
    const saved = withoutChild(await savedSelections(rootDir), plugin.path);

    delete saved.layout;
    await run("git", ["init", "--quiet"], { cwd: path.join(rootDir, plugin.path) });

    await record("update-unsafe-path", rootDir, ["update", "--config", await selectionsFile(saved), ...everyRun], {
      expect: (document, exitCode) => exitCode === 1 && reports("APPLY_UNSAFE_PATH")(document),
    });
  },

  /** A nested child whose Composer can't reach its repository, then a rerun that can. */
  async nestedComposerFailure() {
    const { rootDir, children } = await site("nested-composer-failure", { plugin: "prefix" });
    const cache = await mkdtemp(path.join(tmpdir(), "devella-capture-composer-"));

    await record(
      "install-failed-nested",
      rootDir,
      ["init", "--config", await selectionsFile(siteSelections(children, "nested")), ...everyRun],
      {
        env: { ...process.env, COMPOSER_DISABLE_NETWORK: "1", COMPOSER_CACHE_DIR: cache },
        expect: (document) =>
          (document.phases ?? []).some((phase) => phase.status === "failed" && phase.cwd === children[0].path),
      },
    );

    await rm(cache, { recursive: true, force: true });
    await record("update-after-failed-nested", rootDir, ["update", ...everyRun], { expect: succeeded });
  },
};

// Node's test runner doesn't match this file's name, but it runs Configra for real, so refuse anyway.
if (process.env.NODE_TEST_CONTEXT) {
  console.error("This script installs packages and isn't a unit test. Run it through the VM script.");
  process.exit(1);
}

let configra;

try {
  configra = findConfigra();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const requested = process.argv.slice(2);
const unknown = requested.filter((name) => !Object.hasOwn(scenarios, name));

if (unknown.length) {
  console.error(`Unknown scenario ${unknown.join(", ")}. Use ${Object.keys(scenarios).join(", ")}.`);
  process.exit(1);
}

console.log(`Capturing fixtures from Configra ${configra.manifest.version}`);
await rm(sitesDirectory, { recursive: true, force: true });
selectionsDirectory = await mkdtemp(path.join(tmpdir(), "devella-capture-selections-"));

for (const [name, scenario] of Object.entries(scenarios)) {
  if (requested.length && !requested.includes(name)) continue;

  console.log(`\nScenario ${name}`);

  try {
    await scenario();
  } catch (error) {
    unexpected.push(`${name}: ${error.stack ?? error}`);
  }
}

for (const schema of ["config.v1.json", "output.v1.json", "version.v1.json"]) {
  files[`schemas/${schema}`] = JSON.parse(
    await readFile(path.join(configra.directory, "dist", "schemas", schema), "utf8"),
  );
}

await rm(selectionsDirectory, { recursive: true, force: true });
await rm(bundleFile, { force: true });

// A capture that went wrong leaves no bundle, so the VM script has nothing to write into the checkout.
if (unexpected.length) {
  for (const problem of unexpected) console.error(`UNEXPECTED: ${problem}`);

  process.exit(1);
}

await mkdir(path.dirname(bundleFile), { recursive: true });
await writeFile(bundleFile, JSON.stringify({ configra: configra.manifest.version, commands, files }));
console.log(`\nWrote ${Object.keys(files).length} documents to ${bundleFile}`);
