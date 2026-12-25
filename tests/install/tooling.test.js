/**
 * Tooling Stage Tests
 * @file Verify the selections, commands, merges, conflict handling, reporting, and records of the tooling stage.
 *
 * A fake runner answers each Configra run with a document captured from a real Configra. Where a test needs a
 * document no capture produces, it derives one from a captured document and says so.
 */

import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { tmpdir } from "node:os";
import { access, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { CancelledError } from "../../src/cli/wizard.js";
import { normalizeSettings } from "../../src/config/normalize.js";
import { configFilename, readConfigText, saveConfig } from "../../src/config/store.js";
import { validateSlug } from "../../src/config/validation.js";
import { setupGit, standaloneChildren } from "../../src/install/git.js";
import { ToolingError } from "../../src/install/integrations/configra.js";
import {
  buildSelections,
  classifyResult,
  conflictChoices,
  mergeSelections,
  phpChecksNotice,
  setupTooling,
  stopChoice,
} from "../../src/install/tooling.js";
import { byteOrderMark } from "../../src/system/json.js";
import { compareVersions, minimumVersions } from "../../src/system/versions.js";
import { configraRunner, fakeConfigra, isConfigraRun, readFixture } from "../fixtures/configra.js";
import { recordingReporter, savedSettings, temporaryProject } from "../fixtures/project.js";
import { validate } from "../fixtures/schema.js";

// The capture script builds its sites with these names, so the captured documents hold the same paths and values.
const themePath = "wp-content/themes/check-theme";
const pluginPath = "wp-content/plugins/check-plugin";
const themeValues = { prefix: "CassidyDC\\CheckTheme", textDomain: "check-theme" };
const pluginValues = { prefix: "check_plugin_", textDomain: "check-plugin" };

const theme = {
  custom: true,
  useNamespace: true,
  customName: "Check Theme",
  customSlug: "check-theme",
  customNamespace: "CassidyDC\\CheckTheme",
};

const plugin = {
  custom: true,
  useNamespace: false,
  customName: "Check Plugin",
  customSlug: "check-plugin",
  customFunctionPrefix: "check_plugin_",
};

const noChild = { custom: false };
const tooling = { enabled: true, scope: "Site", hooks: true, commitMessages: "Plain" };

/** The record a successful Site run leaves for a site with both children. */
const appliedBoth = {
  scope: "Site",
  commitMessages: "plain",
  children: { [themePath]: themeValues, [pluginPath]: pluginValues },
};

/**
 * Build a tooling stage context in a temporary project, with its saved configuration and custom directories.
 *
 * @param {import("node:test").TestContext} t Active test context.
 * @param {{overrides?: object, applied?: object, responses?: Array, other?: Function, prompt?: Function, interactive?: boolean, gitRoot?: boolean, gitChildren?: Record<string, boolean>, configra?: object|null}} [options={}] Settings overrides by section, the saved applied record, the Configra responses, a handler for other commands, the prompt, and the stage's environment. Without `gitChildren`, every standalone child is a repository root, as the Git stage leaves it.
 * @returns {Promise<object>} The context with its project, reporter events, recorded calls, and Configra runs.
 */
async function stage(t, options = {}) {
  const { overrides = {}, applied, responses = [], other, prompt, interactive = true, gitRoot = true } = options;
  const rootDir = await temporaryProject(t);

  const raw = savedSettings({
    wordpress: { projectType: "Both" },
    theme,
    plugin,
    git: { enabled: true },
    ...overrides,
    tooling: { ...tooling, ...overrides.tooling, ...(applied ? { applied } : {}) },
  });

  const settings = normalizeSettings(raw, rootDir, { git: { root: null }, configra: true });

  await saveConfig(rootDir, raw);

  for (const kind of ["theme", "plugin"]) {
    if (settings[kind].custom) {
      await mkdir(path.join(rootDir, `wp-content/${kind}s/${settings[kind].customSlug}`), { recursive: true });
    }
  }

  const { events, reporter } = recordingReporter();
  const runner = configraRunner(responses, other);

  const context = {
    rootDir,
    settings,
    reporter,
    runCommand: runner.runCommand,
    prompt,
    interactive,
    configra: Object.hasOwn(options, "configra") ? options.configra : fakeConfigra,
    git: {
      repositoryRoot: gitRoot,
      children:
        options.gitChildren ?? Object.fromEntries(standaloneChildren(settings).map((child) => [child.path, true])),
    },
  };

  return { rootDir, raw, settings, events, context, ...runner };
}

/**
 * Write Configra's saved selections into a project, as an earlier run left them.
 *
 * @param {string} rootDir Project directory.
 * @param {object|string} selections The saved config, or its exact text.
 * @returns {Promise<void>} Resolves after the file is written.
 */
async function saveSelections(rootDir, selections) {
  await mkdir(path.join(rootDir, ".configra"), { recursive: true });

  await writeFile(
    path.join(rootDir, ".configra/config.json"),
    typeof selections === "string" ? selections : `${JSON.stringify(selections, null, "\t")}\n`,
  );
}

/**
 * Read the selections a real Configra saved for the site with both children, with the `$schema` it writes.
 *
 * @returns {object} A saved config document.
 */
function savedSiteSelections() {
  return {
    $schema: "https://unpkg.com/@cassidydc/configra@0.1.0/dist/schemas/config.v1.json",
    ...readFixture("init-site").selections,
  };
}

/**
 * Read the applied record from a project's saved configuration.
 *
 * @param {string} rootDir Project directory.
 * @returns {Promise<object|undefined>} The `tooling.applied` record.
 */
async function appliedIn(rootDir) {
  return JSON.parse(await readConfigText(rootDir)).tooling?.applied;
}

/**
 * Collect the text of every reporter event, to check what was and wasn't printed.
 *
 * @param {Array<Array<*>>} events Recorded reporter events.
 * @returns {string} Every message, one per line.
 */
const printed = (events) => events.map(([, message]) => message ?? "").join("\n");

/**
 * Create a prompt that answers each conflict question from a list and records what it was asked.
 *
 * @param {string[]} answers The choice to pick for each question, in order.
 * @returns {{questions: object[], prompt: Function}} The recorded questions and the prompt.
 */
function conflictPrompt(answers) {
  const questions = [];
  const queue = [...answers];

  return {
    questions,
    prompt: async (options) => {
      questions.push(options);
      assert.equal(options.name, "decision");

      return { decision: queue.shift() };
    },
  };
}

/**
 * Copy a captured document with one diagnostic's code replaced.
 * No capture produces these codes: one can't occur while every conflict offers both actions, and the other
 * reports an unexpected failure inside Configra.
 *
 * @param {string} name Fixture to derive from.
 * @param {string} from Code to replace.
 * @param {string} to Code to use in its place.
 * @returns {object} The derived document.
 */
function withCode(name, from, to) {
  const document = readFixture(name);

  for (const diagnostic of document.diagnostics) {
    if (diagnostic.code === from) diagnostic.code = to;
  }

  return document;
}

const { retain: keep, replace } = conflictChoices;
const stop = stopChoice;

/** The codes whose messages Devella's own messages stand in for, because they name Configra flags or commands. */
const replacedCodes = [
  "INSTALL_FAILED",
  "APPLY_CONFLICTS_UNRESOLVED",
  "PLAN_DECISION_UNKNOWN",
  "PLAN_DECISION_NOT_OFFERED",
];

test("a first run passes Devella's selections for a site with children and deletes the temporary file", async (t) => {
  const { context, rootDir, runs, calls } = await stage(t, { responses: ["init-site"] });

  assert.deepEqual(await setupTooling(context), { ran: true });
  assert.equal(runs.length, 1);
  const [run] = runs;

  assert.deepEqual(run.args, [
    "init",
    "--cwd",
    rootDir,
    "--config",
    run.file,
    "--json",
    "--install",
    "--install-hooks",
  ]);
  assert.equal(run.cwd, rootDir);
  assert.equal(run.output, "json");
  assert.ok(run.file.startsWith(tmpdir()));
  await assert.rejects(access(run.file), { code: "ENOENT" });

  assert.deepEqual(run.selections, {
    version: 1,
    project: "wordpress-site",
    packages: [themePath, pluginPath],
    commitMessages: "plain",
    wordpress: { packages: { [themePath]: themeValues, [pluginPath]: pluginValues } },
  });

  assert.deepEqual(validate(readFixture("schemas/config.v1"), run.selections), []);
  assert.deepEqual(await appliedIn(rootDir), { ".": appliedBoth });
  // Configra is run with Node.js and its entry file, never through a shell or npx.
  assert.ok(calls.every(({ command }) => command === process.execPath));
});

test("a site without children passes no packages, languages, or tools, and gets one line for the PHP warnings", async (t) => {
  const { context, runs, events } = await stage(t, {
    overrides: { theme: noChild, plugin: noChild },
    responses: ["init-site-without-children"],
  });

  await setupTooling(context);
  assert.deepEqual(runs[0].selections, { version: 1, project: "wordpress-site", commitMessages: "plain" });
  assert.deepEqual(validate(readFixture("schemas/config.v1"), runs[0].selections), []);
  const warnings = readFixture("init-site-without-children").diagnostics.filter(
    (diagnostic) => diagnostic.code === "SELECTION_TOOL_NOTHING_TO_CHECK",
  );

  assert.ok(warnings.length > 0);
  for (const { message } of warnings) assert.ok(!printed(events).includes(message));
  assert.equal(events.filter(([, message]) => message === phpChecksNotice).length, 1);

  // With a package the user added, the same code can be about another tool, so every warning is printed.
  const added = await stage(t, {
    overrides: { theme: noChild, plugin: noChild },
    applied: { ".": { scope: "Site", commitMessages: "plain", children: {} } },
    responses: ["init-site-without-children"],
  });

  await saveSelections(added.rootDir, {
    ...readFixture("init-site-without-children").selections,
    packages: ["wp-content/mu-plugins/loader.php"],
  });

  await setupTooling(added.context);
  for (const { message } of warnings) assert.ok(printed(added.events).includes(message));
  assert.ok(!printed(added.events).includes(phpChecksNotice));
});

test("a site without children is told about a tool other than the PHP tools that Configra left out", async (t) => {
  const document = readFixture("init-site-without-children");
  const left = document.diagnostics.filter(({ code }) => code === "SELECTION_TOOL_NOTHING_TO_CHECK");

  // Derived from a capture: the user also selected a tool that this site gives nothing to do.
  const other = { ...left[0], message: "actionlint has nothing to check because the project has no workflows." };
  const { context, events } = await stage(t, {
    overrides: { theme: noChild, plugin: noChild },
    responses: [
      {
        ...document,
        diagnostics: [...document.diagnostics, other],
        selections: { ...document.selections, tools: [...document.selections.tools, "actionlint"] },
      },
    ],
  });

  await setupTooling(context);
  for (const { message } of [...left, other]) assert.ok(printed(events).includes(message));
  assert.ok(!printed(events).includes(phpChecksNotice));
});

test("hooks and the commit-message mode are passed only when hooks are on and the target is a repository root", async (t) => {
  const off = await stage(t, { overrides: { tooling: { hooks: false } }, responses: ["init-site"] });

  await setupTooling(off.context);
  assert.ok(!off.runs[0].args.includes("--install-hooks"));
  assert.ok(off.runs[0].args.includes("--install"));
  assert.equal(off.runs[0].selections.commitMessages, undefined);
  assert.equal((await appliedIn(off.rootDir))["."].commitMessages, undefined);

  const noRoot = await stage(t, { gitRoot: false, responses: ["init-site"] });

  await setupTooling(noRoot.context);
  assert.ok(!noRoot.runs[0].args.includes("--install-hooks"));

  const conventional = await stage(t, {
    overrides: { tooling: { commitMessages: "Conventional" } },
    responses: ["init-site"],
  });

  await setupTooling(conventional.context);
  assert.equal(conventional.runs[0].selections.commitMessages, "conventional");

  // On an update, a saved tool list without lefthook means the user removed it, so activation is skipped.
  const removed = await stage(t, { applied: { ".": appliedBoth }, responses: ["update-unchanged"] });
  const saved = savedSiteSelections();

  await saveSelections(removed.rootDir, { ...saved, tools: saved.tools.filter((tool) => tool !== "lefthook") });
  await setupTooling(removed.context);
  assert.ok(!removed.runs[0].args.includes("--install-hooks"));
  assert.match(printed(removed.events), /no longer selects lefthook/);
});

test("a child with its own repository or a linked child is left out of the site's tooling with a notice", async (t) => {
  const { context, rootDir, runs, events } = await stage(t, { responses: ["init-site-without-children"] });
  const elsewhere = path.join(rootDir, "linked-theme");

  await mkdir(path.join(rootDir, pluginPath, ".git"));
  await mkdir(elsewhere);
  await rm(path.join(rootDir, themePath), { recursive: true });
  await symlink(elsewhere, path.join(rootDir, themePath));
  await setupTooling(context);

  assert.deepEqual(runs[0].selections, { version: 1, project: "wordpress-site", commitMessages: "plain" });
  const warnings = events.filter(([name]) => name === "warn").map(([, message]) => message);

  assert.ok(warnings.some((message) => message.startsWith(pluginPath) && /its own Git repository/.test(message)));
  assert.ok(warnings.some((message) => message.startsWith(themePath) && /symbolic link/.test(message)));
  assert.deepEqual((await appliedIn(rootDir))["."].children, {});
});

test("child-local tooling is one run at the site root with the nested layout", async (t) => {
  const { context, rootDir, runs } = await stage(t, {
    overrides: { tooling: { scope: "Site with child-local tooling" } },
    responses: ["init-nested"],
  });

  await setupTooling(context);
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].args, [
    "init",
    "--cwd",
    rootDir,
    "--config",
    runs[0].file,
    "--json",
    "--install",
    "--install-hooks",
  ]);

  // Configra gives each child its plugin or theme preset itself, and takes the prefix and text domain from
  // the same place as in the single layout.
  assert.deepEqual(runs[0].selections, {
    version: 1,
    project: "wordpress-site",
    layout: "nested",
    packages: [themePath, pluginPath],
    commitMessages: "plain",
    wordpress: { packages: { [themePath]: themeValues, [pluginPath]: pluginValues } },
  });

  assert.deepEqual(validate(readFixture("schemas/config.v1"), runs[0].selections), []);
  const captured = readFixture("init-nested").selections;

  assert.equal(captured.layout, "nested");
  assert.deepEqual(captured.wordpress.packages, runs[0].selections.wordpress.packages);
  assert.deepEqual(await appliedIn(rootDir), { ".": { ...appliedBoth, scope: "Site with child-local tooling" } });

  // A child with its own repository can't be a nested package either, and the Site scope names no layout.
  const leftOut = await stage(t, {
    overrides: { tooling: { scope: "Site with child-local tooling" } },
    responses: ["init-nested"],
  });

  await mkdir(path.join(leftOut.rootDir, pluginPath, ".git"));
  await setupTooling(leftOut.context);
  assert.deepEqual(leftOut.runs[0].selections.packages, [themePath]);
  assert.equal(leftOut.runs[0].selections.layout, "nested");
  assert.match(printed(leftOut.events), /has its own Git repository, so the site's tooling leaves it out/);

  const site = await stage(t, { responses: ["init-site"] });

  await setupTooling(site.context);
  assert.ok(!Object.hasOwn(site.runs[0].selections, "layout"));
});

test("the layout follows the scope answer when it changes, and a layout chosen through Configra stays", async (t) => {
  const childLocal = "Site with child-local tooling";
  const nested = { ...savedSiteSelections(), ...readFixture("init-nested").selections };

  // Site to child-local: the saved selections gain the nested layout, and nothing else changes.
  const toNested = await stage(t, {
    overrides: { tooling: { scope: childLocal } },
    applied: { ".": appliedBoth },
    responses: ["update-nested-unchanged"],
  });

  const single = savedSiteSelections();

  await saveSelections(toNested.rootDir, single);
  await setupTooling(toNested.context);
  assert.deepEqual(toNested.runs[0].args.slice(0, 4), ["update", "--cwd", toNested.rootDir, "--config"]);
  assert.deepEqual(toNested.runs[0].selections, { ...single, layout: "nested" });
  assert.equal((await appliedIn(toNested.rootDir))["."].scope, childLocal);

  // Child-local to Site: the layout field goes, and Configra keeps each child's overrides for a switch back.
  const toSingle = await stage(t, {
    applied: { ".": { ...appliedBoth, scope: childLocal } },
    responses: ["update-nested-to-single"],
  });

  // Only the plugin's installed packages are still there, so the notice names that directory alone.
  await mkdir(path.join(toSingle.rootDir, pluginPath, "vendor"));
  await saveSelections(toSingle.rootDir, nested);
  await setupTooling(toSingle.context);
  const { layout, ...withoutLayout } = nested;

  assert.equal(layout, "nested");
  assert.deepEqual(toSingle.runs[0].selections, withoutLayout);
  assert.deepEqual(toSingle.runs[0].selections.overrides, nested.overrides);
  assert.deepEqual(validate(readFixture("schemas/config.v1"), toSingle.runs[0].selections), []);
  assert.equal((await appliedIn(toSingle.rootDir))["."].scope, "Site");

  // Configra reports each directory that loses its tooling, and Devella prints that like any diagnostic.
  const removals = readFixture("update-nested-to-single").diagnostics.filter(({ code }) =>
    ["PLAN_PACKAGE_TOOLING_REMOVED", "ENTRY_ORPHANED"].includes(code),
  );

  assert.equal(new Set(removals.map(({ code }) => code)).size, 2);
  for (const { message } of removals) assert.ok(printed(toSingle.events).includes(message));
  assert.ok(printed(toSingle.events).includes(`Delete ${pluginPath}/vendor/ before the next commit`));

  // The answer didn't change, so a layout the user set through Configra is theirs: an unchanged rerun.
  const kept = await stage(t, { applied: { ".": appliedBoth }, responses: ["update-nested-unchanged"] });

  await saveSelections(kept.rootDir, nested);
  await setupTooling(kept.context);
  assert.deepEqual(kept.runs[0].args, ["update", "--cwd", kept.rootDir, "--json", "--install", "--install-hooks"]);

  const target = { path: ".", preset: "wordpress-site", children: appliedBoth.children, gitRoot: true };
  const nestedTarget = { ...target, layout: "nested" };

  // Without a record, Devella adds the nested layout it was asked for and never takes one away.
  assert.equal(mergeSelections(single, nestedTarget, toNested.settings, undefined).layout, "nested");
  assert.equal(mergeSelections(nested, target, toSingle.settings, undefined).layout, "nested");
  assert.ok(!Object.hasOwn(mergeSelections(single, target, toSingle.settings, undefined), "layout"));
});

test("a child that moves from child-local tooling to standalone keeps the files its new tooling uses", async (t) => {
  const applied = { ".": { ...appliedBoth, scope: "Site with child-local tooling" } };
  const saved = { ...savedSiteSelections(), ...readFixture("init-nested").selections };
  const removal = readFixture("update-nested-child-moved");
  const keeps = `Keep the files that the warnings above say to delete in ${pluginPath}. Its new standalone tooling uses them.`;

  assert.ok(
    removal.diagnostics.some(
      ({ code, path: where }) => code === "PLAN_PACKAGE_TOOLING_REMOVED" && where === pluginPath,
    ),
  );

  const { context, rootDir, runs, events } = await movingStage(t, {
    scope: "Standalone plugin",
    applied,
    saved,
    responses: ["update-nested-child-moved", "init-standalone-plugin"],
  });

  for (const child of [themePath, pluginPath]) await mkdir(path.join(rootDir, child, "vendor"));

  await setupTooling(context);

  // The theme stays in the site, in the default layout, and the plugin's entry holds nothing of the user's.
  assert.ok(!Object.hasOwn(runs[0].selections, "layout"));
  assert.deepEqual(runs[0].selections.packages, [themePath]);
  assert.deepEqual(Object.keys(runs[0].selections.overrides), [themePath]);
  assert.deepEqual(validate(readFixture("schemas/config.v1"), runs[0].selections), []);
  for (const { message } of removal.diagnostics) assert.ok(printed(events).includes(message));
  // Only the child that stays in the site is told to delete its installed packages.
  assert.ok(printed(events).includes(`Delete ${themePath}/vendor/ before the next commit`));
  assert.ok(!printed(events).includes(`${pluginPath}/vendor/ before`));
  const messages = events.map(([, message]) => message);

  assert.ok(
    messages.indexOf(keeps) >
      messages.findIndex((message) => message?.startsWith(`Development tooling is set up for ${pluginPath}`)),
  );

  // An answer that leaves no site child takes the layout out too.
  const emptied = await movingStage(t, {
    scope: "Standalone theme and plugin",
    applied,
    saved,
    responses: ["update-nested-child-moved", "init-standalone-theme", "init-standalone-plugin"],
  });

  await setupTooling(emptied.context);
  assert.ok(!Object.hasOwn(emptied.runs[0].selections, "layout"));
  assert.deepEqual(emptied.runs[0].selections.packages, []);
  assert.deepEqual(emptied.runs[0].selections.overrides, {});

  // Derived from captures: the same removal in a run whose install failed. A rerun doesn't report it again.
  const failedRun = { ...readFixture("install-failed-composer"), diagnostics: removal.diagnostics };
  const interrupted = await movingStage(t, { scope: "Standalone plugin", applied, saved, responses: [failedRun] });

  await assert.rejects(setupTooling(interrupted.context), (error) => error.kind === "dependencies");
  assert.match(printed(interrupted.events), /check-plugin wasn't made a standalone project yet.*Keep the files/);
});

test("a composer.json that Configra emptied is deleted before a standalone child's first run", async (t) => {
  /**
   * Set up the standalone plugin with a `composer.json` of its own.
   *
   * @param {string} text The file's content before the stage.
   * @param {boolean} [again=false] Whether the plugin already has Configra's saved selections.
   * @returns {Promise<string|null>} The file's content after the stage, or null when it's gone.
   */
  const composerAfter = async (text, again = false) => {
    const { context, rootDir } = await stage(t, {
      overrides: { theme: noChild, tooling: { scope: "Standalone plugin" } },
      responses: [again ? "update-unchanged" : "init-standalone-plugin"],
    });
    const file = path.join(rootDir, pluginPath, "composer.json");

    if (again) {
      await saveSelections(path.join(rootDir, pluginPath), readFixture("init-standalone-plugin").selections);
    }

    await writeFile(file, text);
    await setupTooling(context);

    return readFile(file, "utf8").catch(() => null);
  };

  for (const empty of ["{}\n", "{}", "{\n}\n"]) assert.equal(await composerAfter(empty), null);
  assert.equal(await composerAfter('{ "name": "a/b" }\n'), '{ "name": "a/b" }\n');
  assert.equal(await composerAfter("not JSON"), "not JSON");
  assert.equal(await composerAfter("{}\n", true), "{}\n");
});

test("conflicts over files and fields that a scope change makes unnecessary can keep or delete each one", async (t) => {
  const document = readFixture("nested-removal-conflict");
  const saved = { ...savedSiteSelections(), ...readFixture("init-nested").selections };
  const decided = readFixture("nested-removal-decided").conflicts;
  const { questions, prompt } = conflictPrompt(decided.map(({ decision }) => (decision === "retain" ? keep : replace)));

  const { context, rootDir, runs } = await stage(t, {
    applied: { ".": { ...appliedBoth, scope: "Site with child-local tooling" } },
    responses: ["nested-removal-conflict", "nested-removal-decided"],
    prompt,
  });

  await saveSelections(rootDir, saved);
  await setupTooling(context);

  // One is a field of a manifest, and the choice says that Configra may delete it.
  assert.ok(document.conflicts.some(({ id }) => id.startsWith(`${pluginPath}/package.json#`)));
  assert.equal(questions.length, document.conflicts.length);
  for (const { choices } of questions) assert.ok(choices.some((choice) => /may overwrite or delete/.test(choice)));
  assert.deepEqual(
    runs[1].args.filter((argument, index) => runs[1].args[index - 1] === "--decision"),
    decided.map(({ id, decision }) => `${id}=${decision}`),
  );
});

test("every child left out of a nested run, and a workspace Configra wants by name, are reported", async (t) => {
  const childLocal = { tooling: { scope: "Site with child-local tooling" } };
  const none = await stage(t, { overrides: childLocal, responses: ["init-site-without-children"] });

  for (const child of [themePath, pluginPath]) await mkdir(path.join(none.rootDir, child, ".git"));

  await setupTooling(none.context);
  assert.deepEqual(none.runs[0].selections, {
    version: 1,
    project: "wordpress-site",
    layout: "nested",
    commitMessages: "plain",
  });

  // Derived from a capture: Devella registers no npm workspaces, so no scenario produces this error.
  const workspace = await stage(t, {
    overrides: childLocal,
    responses: [withCode("decision-unknown", "PLAN_DECISION_UNKNOWN", "SELECTION_WORKSPACE_BY_PATH")],
  });

  await assert.rejects(
    setupTooling(workspace.context),
    (error) => error instanceof ToolingError && error.kind === "failed",
  );
  assert.equal(workspace.runs.length, 1);
});

test("a standalone scope runs Configra in each child with its preset, and the site gets no run", async (t) => {
  const { context, rootDir, runs, calls } = await stage(t, {
    overrides: { tooling: { scope: "Standalone theme and plugin" } },
    responses: ["init-standalone-theme", "init-standalone-plugin"],
  });

  // Devella's root files sit outside a standalone child, so a Prettier at the root formats nothing.
  await mkdir(path.join(rootDir, "node_modules/prettier"), { recursive: true });
  await writeFile(path.join(rootDir, "node_modules/prettier/package.json"), '{ "bin": "./bin/prettier.cjs" }');
  await writeFile(path.join(rootDir, "composer.json"), "{}\n");
  await setupTooling(context);
  assert.equal(runs.length, 2);
  assert.equal(calls.length, 2);

  for (const [index, [child, preset, values]] of [
    [themePath, "wordpress-theme", themeValues],
    [pluginPath, "wordpress-plugin", pluginValues],
  ].entries()) {
    const run = runs[index];
    const directory = path.join(rootDir, child);

    assert.deepEqual(run.args, [
      "init",
      "--cwd",
      directory,
      "--config",
      run.file,
      "--json",
      "--install",
      "--install-hooks",
    ]);
    assert.equal(run.cwd, directory);

    // The prefix and text domain sit under the path `.`, and the presets take no packages list.
    assert.deepEqual(run.selections, {
      version: 1,
      project: preset,
      commitMessages: "plain",
      wordpress: { packages: { ".": values } },
    });

    assert.deepEqual(validate(readFixture("schemas/config.v1"), run.selections), []);
    const captured = readFixture(`init-standalone-${preset.split("-")[1]}`).selections;

    assert.equal(captured.project, preset);
    assert.deepEqual(captured.wordpress.packages, { ".": values });
  }

  const record = { scope: "Standalone theme and plugin", commitMessages: "plain" };

  assert.deepEqual(await appliedIn(rootDir), {
    [themePath]: { ...record, children: { ".": themeValues } },
    [pluginPath]: { ...record, children: { ".": pluginValues } },
  });
});

test("a mixed scope sets up the site for the child it keeps, then the standalone child", async (t) => {
  // The site sits inside a larger repository, so only the standalone child is a repository root with hooks.
  const { context, rootDir, runs, events } = await stage(t, {
    overrides: { tooling: { scope: "Standalone theme" } },
    responses: ["init-site", "init-standalone-theme"],
    gitRoot: false,
  });

  await setupTooling(context);
  assert.deepEqual(runs[0].args, ["init", "--cwd", rootDir, "--config", runs[0].file, "--json", "--install"]);
  assert.deepEqual(runs[0].selections.packages, [pluginPath]);
  assert.deepEqual(runs[0].selections.wordpress.packages, { [pluginPath]: pluginValues });
  assert.deepEqual(runs[1].args.slice(0, 3), ["init", "--cwd", path.join(rootDir, themePath)]);
  assert.equal(runs[1].args.at(-1), "--install-hooks");
  assert.deepEqual(runs[1].selections.wordpress.packages, { ".": themeValues });
  assert.deepEqual(Object.keys(await appliedIn(rootDir)), [".", themePath]);
  assert.ok(printed(events).includes(`Development tooling is set up for ${themePath}, with its Git hooks active.`));
  assert.ok(printed(events).includes("Development tooling is set up for the site."));

  // A linked child that the Git stage left alone gets no run.
  const linked = await stage(t, {
    overrides: { tooling: { scope: "Standalone theme" } },
    responses: ["init-site"],
    gitChildren: {},
  });

  await setupTooling(linked.context);
  assert.equal(linked.runs.length, 1);
  assert.equal(linked.runs[0].cwd, linked.rootDir);
});

/**
 * Build a stage for a site whose tooling an earlier run set up, and run the Git stage as the installer does.
 * Its `git init` creates the repository, as Git would.
 *
 * @param {import("node:test").TestContext} t Active test context.
 * @param {{scope: string, applied?: object, saved?: object|string, responses: Array}} options The new scope, the applied record, the site's saved selections, and the Configra responses.
 * @returns {Promise<object>} The stage, with what the Git stage returned in its context.
 */
async function movingStage(t, { scope, applied, saved = savedSiteSelections(), responses }) {
  const moved = await stage(t, {
    overrides: { tooling: { scope } },
    applied,
    responses,
    other: async (command, args, { cwd }) => {
      if (command === "git" && args[0] === "init") await mkdir(path.join(cwd, ".git"));

      return {};
    },
  });

  await mkdir(path.join(moved.rootDir, ".git"));
  await saveSelections(moved.rootDir, saved);
  moved.context.git = await setupGit(moved.context);

  return moved;
}

/**
 * Check whether a project's directory is the root of a Git repository.
 *
 * @param {string} rootDir Project directory.
 * @param {string} relative Project-relative path.
 * @returns {Promise<boolean>} Whether the directory holds `.git`.
 */
const hasRepository = (rootDir, relative) =>
  access(path.join(rootDir, relative, ".git")).then(
    () => true,
    () => false,
  );

/**
 * Check whether the site's `.gitignore` reopens a child, so the site repository tracks it.
 *
 * @param {string} rootDir Project directory.
 * @param {string} child The child's project-relative path.
 * @returns {Promise<boolean>} Whether the site repository tracks the child.
 */
const isTracked = async (rootDir, child) =>
  (await readFile(path.join(rootDir, ".gitignore"), "utf8")).split("\n").includes(`!/${child}/`);

test("a child that becomes standalone leaves the site's selections before it gets its repository and its own run", async (t) => {
  /** Answer the site's update after checking that the plugin has no repository yet. */
  const checkedUpdate = async () => {
    assert.equal(await hasRepository(moved.rootDir, pluginPath), false);
    assert.equal(await isTracked(moved.rootDir, pluginPath), true);

    return "update-merged";
  };

  const moved = await movingStage(t, {
    scope: "Standalone plugin",
    applied: { ".": appliedBoth },
    responses: [checkedUpdate, "init-standalone-plugin"],
  });

  const { context, rootDir, runs, events } = moved;

  await setupTooling(context);

  assert.deepEqual(runs[0].args, [
    "update",
    "--cwd",
    rootDir,
    "--config",
    runs[0].file,
    "--json",
    "--install",
    "--install-hooks",
  ]);
  assert.deepEqual(runs[0].selections.packages, [themePath]);
  assert.deepEqual(validate(readFixture("schemas/config.v1"), runs[0].selections), []);
  assert.deepEqual(runs[1].args.slice(0, 3), ["init", "--cwd", path.join(rootDir, pluginPath)]);
  assert.equal(runs[1].selections.project, "wordpress-plugin");
  assert.equal(await hasRepository(rootDir, pluginPath), true);
  assert.equal(await isTracked(rootDir, pluginPath), false);
  assert.equal(await isTracked(rootDir, themePath), true);

  assert.ok(
    events.some(
      ([name, message]) => name === "warn" && message.startsWith(`${pluginPath} becomes a standalone project`),
    ),
  );

  assert.deepEqual(await appliedIn(rootDir), {
    ".": { scope: "Standalone plugin", commitMessages: "plain", children: { [themePath]: themeValues } },
    [pluginPath]: { scope: "Standalone plugin", commitMessages: "plain", children: { ".": pluginValues } },
  });

  // When every child moved out, the site's existing tooling still gets its update, as a site without children.
  const emptied = await movingStage(t, {
    scope: "Standalone theme and plugin",
    applied: { ".": appliedBoth },
    responses: ["update-merged", "init-standalone-theme", "init-standalone-plugin"],
  });

  await setupTooling(emptied.context);
  assert.equal(emptied.runs[0].cwd, emptied.rootDir);
  assert.deepEqual(emptied.runs[0].selections.packages, []);
  assert.deepEqual(emptied.runs[0].selections.wordpress.packages, {});
  assert.deepEqual((await appliedIn(emptied.rootDir))["."].children, {});
  for (const child of [themePath, pluginPath]) assert.equal(await hasRepository(emptied.rootDir, child), true);
});

test("a site update that fails, stops at a conflict, or is left alone leaves the moving child in the site", async (t) => {
  for (const { responses, saved, kind } of [
    { responses: ["hooks-blocked"], kind: "hooks" },
    { responses: ["update-conflict"], kind: "conflicts" },
    { responses: [], saved: "{ not json", kind: "failed" },
    { responses: ["state-newer"] },
    { responses: [], saved: { ...savedSiteSelections(), version: 2 } },
  ]) {
    const { context, rootDir, runs, events } = await movingStage(t, {
      scope: "Standalone plugin",
      applied: { ".": appliedBoth },
      saved,
      responses,
    });

    if (kind) await assert.rejects(setupTooling(context), (error) => error.kind === kind);
    else assert.deepEqual(await setupTooling(context), { ran: true });

    assert.equal(runs.length, responses.length);
    assert.equal(await hasRepository(rootDir, pluginPath), false);
    assert.equal(await isTracked(rootDir, pluginPath), true);
    assert.deepEqual(await appliedIn(rootDir), { ".": appliedBoth });
    assert.match(printed(events), /check-plugin wasn't made a standalone project yet.*rerun `devella install`/);
  }
});

test("after a site update whose install failed, the retry's Git stage gives the moved child its repository", async (t) => {
  const first = await movingStage(t, {
    scope: "Standalone plugin",
    applied: { ".": appliedBoth },
    responses: ["install-failed-composer"],
  });

  await assert.rejects(setupTooling(first.context), (error) => error.kind === "dependencies");
  assert.equal(await hasRepository(first.rootDir, pluginPath), false);

  // Configra saved the selections without the plugin before the install, and the removal is done.
  const retry = await movingStage(t, {
    scope: "Standalone plugin",
    applied: await appliedIn(first.rootDir),
    saved: first.runs[0].selections,
    responses: ["update-unchanged", "init-standalone-plugin"],
  });

  assert.deepEqual(retry.context.git, { repositoryRoot: true, children: { [pluginPath]: true }, moving: {} });
  assert.equal(await isTracked(retry.rootDir, pluginPath), false);
  await setupTooling(retry.context);
  assert.equal(retry.runs[0].file, null);
  assert.deepEqual(retry.runs[1].args.slice(0, 3), ["init", "--cwd", path.join(retry.rootDir, pluginPath)]);
});

test("a child the user added to the site's tooling through Configra isn't moved", async (t) => {
  const themeOnly = { scope: "Standalone plugin", commitMessages: "plain", children: { [themePath]: themeValues } };

  const { context, rootDir, runs, events } = await movingStage(t, {
    scope: "Standalone plugin",
    applied: { ".": themeOnly },
    responses: ["update-unchanged"],
  });

  await setupTooling(context);

  // The site's own run leaves the user's package selected, and the child gets no repository and no run.
  assert.equal(runs.length, 1);
  assert.equal(runs[0].cwd, rootDir);
  assert.equal(runs[0].file, null);
  assert.equal(await hasRepository(rootDir, pluginPath), false);
  assert.equal(await isTracked(rootDir, pluginPath), true);
  assert.match(printed(events), /check-plugin wasn't made a standalone project, .*Deselect it through Configra first/);
});

test("a standalone child stays one when the scope moves back to the site", async (t) => {
  const { context, rootDir, runs, events } = await stage(t, {
    applied: { [pluginPath]: { scope: "Standalone plugin", children: { ".": pluginValues } } },
    responses: ["init-site"],
  });

  await mkdir(path.join(rootDir, pluginPath, ".git"));
  await setupTooling(context);
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].selections.packages, [themePath]);
  assert.match(printed(events), /check-plugin is a standalone project, and Devella doesn't move one back/);
  assert.ok((await appliedIn(rootDir))[pluginPath]);
});

test("a standalone child's rerun is an update in its own directory, with only Devella's changed values merged", async (t) => {
  const record = { scope: "Standalone theme", commitMessages: "plain", children: { ".": themeValues } };

  const saved = {
    $schema: "https://unpkg.com/@cassidydc/configra@0.1.0/dist/schemas/config.v1.json",
    ...readFixture("init-standalone-theme").selections,
  };

  const unchanged = await stage(t, {
    overrides: { plugin: noChild, tooling: { scope: "Standalone theme" } },
    applied: { [themePath]: record },
    responses: ["update-unchanged"],
  });

  await saveSelections(path.join(unchanged.rootDir, themePath), saved);
  await setupTooling(unchanged.context);

  assert.deepEqual(unchanged.runs[0].args, [
    "update",
    "--cwd",
    path.join(unchanged.rootDir, themePath),
    "--json",
    "--install",
    "--install-hooks",
  ]);

  // The namespace answer changed in Devella, and the user set a line width through Configra.
  const renamed = await stage(t, {
    overrides: {
      plugin: noChild,
      theme: { ...theme, customNamespace: "CassidyDC\\Renamed" },
      tooling: { scope: "Standalone theme" },
    },
    applied: { [themePath]: record },
    responses: ["update-unchanged"],
  });

  await saveSelections(path.join(renamed.rootDir, themePath), { ...saved, formatting: { lineWidth: 100 } });
  await setupTooling(renamed.context);
  const [run] = renamed.runs;

  assert.ok(run.args.includes("--config"));
  assert.deepEqual(run.selections.wordpress.packages, {
    ".": { prefix: "CassidyDC\\Renamed", textDomain: "check-theme" },
  });
  assert.deepEqual(run.selections.formatting, { lineWidth: 100 });
  assert.equal(run.selections.packages, undefined);
  assert.deepEqual(validate(readFixture("schemas/config.v1"), run.selections), []);

  // A child whose saved config uses another preset is left alone, like the site.
  const other = await stage(t, {
    overrides: { plugin: noChild, tooling: { scope: "Standalone theme" } },
    applied: { [themePath]: record },
  });

  await saveSelections(path.join(other.rootDir, themePath), { ...saved, project: "node" });
  await setupTooling(other.context);
  assert.equal(other.runs.length, 0);
  assert.match(printed(other.events), /"node" preset, not wordpress-theme/);
});

test("an unchanged rerun is an update without a selections file", async (t) => {
  const { context, rootDir, runs } = await stage(t, { applied: { ".": appliedBoth }, responses: ["update-unchanged"] });

  await saveSelections(rootDir, savedSiteSelections());
  const before = await readFile(path.join(rootDir, configFilename), "utf8");

  await setupTooling(context);
  assert.deepEqual(runs[0].args, ["update", "--cwd", rootDir, "--json", "--install", "--install-hooks"]);
  assert.equal(runs[0].file, null);
  assert.equal(await readFile(path.join(rootDir, configFilename), "utf8"), before);
});

test("a changed rerun merges only what Devella owns into the saved selections", async (t) => {
  const { context, rootDir, runs } = await stage(t, {
    overrides: { plugin: noChild, tooling: { commitMessages: "Conventional" } },
    applied: { ".": appliedBoth },
    responses: ["update-merged"],
  });

  const saved = savedSiteSelections();
  const userPlugin = "wp-content/plugins/user-plugin";

  // Changes the user made through Configra, and a decision Configra saved.
  saved.packages.push(userPlugin);
  saved.wordpress.packages[userPlugin] = { prefix: "user_plugin", textDomain: "user-plugin" };
  saved.formatting = { ...saved.formatting, lineWidth: 100 };
  saved.decisions = { ".editorconfig": "retain" };
  saved.repositories = [];
  await saveSelections(rootDir, saved);
  await setupTooling(context);

  const [run] = runs;

  assert.deepEqual(run.args, [
    "update",
    "--cwd",
    rootDir,
    "--config",
    run.file,
    "--json",
    "--install",
    "--install-hooks",
  ]);
  assert.deepEqual(run.selections.packages, [themePath, userPlugin]);
  assert.deepEqual(run.selections.wordpress.packages, {
    [themePath]: saved.wordpress.packages[themePath],
    [userPlugin]: saved.wordpress.packages[userPlugin],
  });
  assert.equal(run.selections.commitMessages, "conventional");

  // Everything Devella doesn't own is passed back as it was saved.
  for (const key of [
    "$schema",
    "version",
    "project",
    "languages",
    "tools",
    "formatting",
    "decisions",
    "repositories",
    "standards",
  ]) {
    assert.deepEqual(run.selections[key], saved[key], key);
  }

  assert.deepEqual(validate(readFixture("schemas/config.v1"), run.selections), []);

  assert.deepEqual((await appliedIn(rootDir))["."], {
    scope: "Site",
    commitMessages: "conventional",
    children: { [themePath]: themeValues },
  });
});

test("the merge adds a new child, keeps the user's values, and adds every child when nothing was recorded", () => {
  const settings = normalizeSettings(
    savedSettings({ wordpress: { projectType: "Both" }, theme, plugin, git: { enabled: true }, tooling }),
    "/tmp/test-site",
    { git: { root: null }, configra: true },
  );

  const target = {
    path: ".",
    preset: "wordpress-site",
    children: { [themePath]: themeValues, [pluginPath]: pluginValues },
    gitRoot: true,
  };

  const saved = savedSiteSelections();
  const themeOnly = structuredClone(saved);

  themeOnly.packages = [themePath];
  delete themeOnly.wordpress.packages[pluginPath];
  // The user changed the theme's prefix through Configra, and Devella's answer for it didn't change.
  themeOnly.wordpress.packages[themePath].prefix = "Changed\\ByUser";

  const added = mergeSelections(themeOnly, target, settings, {
    ...appliedBoth,
    children: { [themePath]: themeValues },
  });

  assert.deepEqual(added.packages, [themePath, pluginPath]);
  assert.deepEqual(added.wordpress.packages[pluginPath], pluginValues);
  assert.equal(added.wordpress.packages[themePath].prefix, "Changed\\ByUser");
  assert.deepEqual(added.tools, saved.tools);
  assert.deepEqual(added.languages, saved.languages);

  // A package the user removed through Configra stays removed while Devella's answers don't change.
  assert.deepEqual(mergeSelections(themeOnly, target, settings, appliedBoth).packages, [themePath]);

  // A saved config without a record: every child is new, and one that is already selected isn't listed twice.
  const unrecorded = mergeSelections(themeOnly, target, settings, undefined);

  assert.deepEqual(unrecorded.packages, [themePath, pluginPath]);
  assert.deepEqual(unrecorded.wordpress.packages[themePath], themeValues);

  // Nothing to change leaves the saved selections exactly as they are.
  assert.deepEqual(mergeSelections(saved, target, settings, appliedBoth), saved);
  assert.deepEqual(validate(readFixture("schemas/config.v1"), buildSelections(target, settings)), []);
});

test("the merged copy keeps the saved file's byte-order mark, indentation, and line endings", async (t) => {
  const { context, rootDir, runs } = await stage(t, {
    overrides: { plugin: noChild },
    applied: { ".": appliedBoth },
    responses: ["update-merged"],
  });

  const text = byteOrderMark + JSON.stringify(savedSiteSelections(), null, "\t").replaceAll("\n", "\r\n") + "\r\n";

  await saveSelections(rootDir, text);
  await setupTooling(context);
  assert.ok(runs[0].text.startsWith(`${byteOrderMark}{\r\n\t"`));
  assert.ok(runs[0].text.endsWith("}\r\n"));
  assert.ok(!/[^\r]\n/.test(runs[0].text));
});

test("saved selections that aren't a JSON object stop the tooling stage before Configra runs", async (t) => {
  for (const text of ["{ not json", "[]", "null"]) {
    const { context, rootDir, runs } = await stage(t, { applied: { ".": appliedBoth } });

    await saveSelections(rootDir, text);

    await assert.rejects(setupTooling(context), (error) => {
      assert.ok(error instanceof ToolingError);
      assert.match(error.message, /\.configra\/config\.json/);
      assert.match(error.message, /Fix the file or delete it, then rerun `devella install`/);
      return true;
    });

    assert.equal(runs.length, 0);
    assert.equal(await readFile(path.join(rootDir, ".configra/config.json"), "utf8"), text);
    assert.deepEqual(await appliedIn(rootDir), { ".": appliedBoth });
  }
});

test("tooling with another preset, another config version, or a newer Configra's state is left alone", async (t) => {
  const otherPreset = await stage(t, { applied: { ".": appliedBoth } });

  await saveSelections(otherPreset.rootDir, { ...savedSiteSelections(), project: "node" });
  assert.deepEqual(await setupTooling(otherPreset.context), { ran: true });
  assert.equal(otherPreset.runs.length, 0);
  assert.match(printed(otherPreset.events), /"node" preset, not wordpress-site/);

  const otherVersion = await stage(t, { applied: { ".": appliedBoth } });

  await saveSelections(otherVersion.rootDir, { ...savedSiteSelections(), version: 2 });
  await setupTooling(otherVersion.context);
  assert.equal(otherVersion.runs.length, 0);
  assert.match(printed(otherVersion.events), /has version 2/);

  // Configra exits with 1 for a newer state, and Devella still finishes without a failure.
  const newerState = await stage(t, {
    overrides: { plugin: noChild },
    applied: { ".": appliedBoth },
    responses: ["state-newer"],
  });

  assert.equal(readFixture("state-newer").exitCode, 1);
  await saveSelections(newerState.rootDir, savedSiteSelections());
  await setupTooling(newerState.context);
  assert.equal(newerState.runs.length, 1);

  // The notice is Configra's message, which names its release, and what Devella did. Nothing is shown as an error.
  const { message } = readFixture("state-newer").diagnostics.find(({ code }) => code === "STATE_VERSION_NEWER");

  assert.match(message, /\d+\.\d+\.\d+/);
  assert.ok(printed(newerState.events).includes(`${message} Devella left the tooling for the site alone.`));
  assert.ok(!newerState.events.some(([level]) => level === "error"));
  assert.ok(!printed(newerState.events).includes("Configra error"));

  for (const { rootDir } of [otherPreset, otherVersion, newerState]) {
    assert.deepEqual(await appliedIn(rootDir), { ".": appliedBoth });
  }
});

test("every diagnostic is printed with its severity, message, and path, on success and on failure", async (t) => {
  for (const name of ["init-site", "install-failed-npm"]) {
    const { context, events } = await stage(t, { responses: [name] });
    const { diagnostics, exitCode } = readFixture(name);

    if (exitCode === 0) await setupTooling(context);
    else await assert.rejects(setupTooling(context), ToolingError);

    for (const { code, severity, message, path: where } of diagnostics) {
      if (replacedCodes.includes(code)) {
        assert.ok(!printed(events).includes(message), message);
        continue;
      }

      const method = { error: "error", warning: "warn", info: "info" }[severity];
      const line = `Configra ${severity}: ${message}${where ? ` (${where})` : ""}`;

      assert.ok(
        events.some(([name, text]) => name === method && text === line),
        line,
      );
    }
  }
});

test("each conflict is asked about, and the same command runs again with one decision for each answer", async (t) => {
  for (const [first, second, saved] of [
    ["init-conflict", "init-conflict-decided", false],
    ["update-conflict", "update-conflict-decided", true],
  ]) {
    const conflicts = readFixture(first).conflicts.filter((conflict) => conflict.decision === undefined);
    const answers = conflicts.map((conflict, index) => (index % 2 ? replace : keep));
    const { questions, prompt } = conflictPrompt(answers);

    const { context, rootDir, runs, events } = await stage(t, {
      overrides: saved ? { tooling: { commitMessages: "Conventional" } } : {},
      applied: saved ? { ".": appliedBoth } : undefined,
      responses: [first, second],
      prompt,
    });

    if (saved) await saveSelections(rootDir, savedSiteSelections());

    await setupTooling(context);
    assert.equal(runs.length, 2);
    assert.equal(questions.length, conflicts.length);

    for (const [index, conflict] of conflicts.entries()) {
      assert.equal(questions[index].type, "select");
      assert.ok(questions[index].message.includes(conflict.path));

      assert.deepEqual(questions[index].choices, [
        ...(conflict.options.includes("retain") ? [keep] : []),
        ...(conflict.options.includes("replace") ? [replace] : []),
        stop,
      ]);

      // Configra's message is shown as written.
      assert.ok(printed(events).includes(conflict.message));
    }

    const decisions = conflicts.flatMap((conflict, index) => [
      "--decision",
      `${conflict.id}=${index % 2 ? "replace" : "retain"}`,
    ]);

    assert.deepEqual(runs[1].args, [...runs[0].args, ...decisions]);
    // The second run reads the same selections file, which is kept until it ends.
    assert.ok(runs[0].file !== null);
    assert.equal(runs[1].file, runs[0].file);
    assert.equal(runs[1].text, runs[0].text);
    await assert.rejects(access(runs[0].file), { code: "ENOENT" });

    // Their messages name Configra flags, so Devella's prompts stand in for them.
    for (const diagnostic of readFixture(first).diagnostics) {
      if (diagnostic.code === "APPLY_CONFLICTS_UNRESOLVED") assert.ok(!printed(events).includes(diagnostic.message));
    }

    assert.ok((await appliedIn(rootDir))["."]);
  }
});

test("a conflict offers only its own options, and an ID that holds an equals sign is passed unchanged", async (t) => {
  // Derived from a capture: every real conflict offers both actions, and no captured ID holds `=`.
  const document = readFixture("init-conflict");
  const [conflict] = document.conflicts;

  document.conflicts = [{ ...conflict, id: "package.json#/scripts/lint=all", options: ["replace"] }];
  const { questions, prompt } = conflictPrompt([replace]);
  const { context, runs } = await stage(t, { responses: [document, "init-conflict-decided"], prompt });

  await setupTooling(context);
  assert.deepEqual(questions[0].choices, [replace, stop]);
  assert.deepEqual(runs[1].args.slice(-2), ["--decision", "package.json#/scripts/lint=all=replace"]);
});

test("a kept competing configuration ends the run as a tooling failure, without planning again", async (t) => {
  const document = readFixture("competing-retained");
  const problem = document.diagnostics.find(({ code }) => code === "PLAN_RETAINED_CONFIG_INCOMPATIBLE");

  const { context, rootDir, runs, events } = await stage(t, {
    overrides: { theme: noChild, plugin: noChild },
    responses: ["competing-conflict", "competing-retained"],
    prompt: conflictPrompt([keep]).prompt,
  });

  await assert.rejects(setupTooling(context), (error) => error instanceof ToolingError && error.kind === "failed");
  assert.equal(document.exitCode, 1);
  assert.equal(runs.length, 2);
  assert.ok(printed(events).includes(problem.message));
  assert.equal(await appliedIn(rootDir), undefined);
});

test("a decision Configra no longer accepts, or a new conflict, plans again once and then fails", async (t) => {
  const undecided = readFixture("init-conflict").conflicts.filter((conflict) => conflict.decision === undefined);
  const answers = undecided.map(() => keep);

  const stale = [
    "decision-unknown",
    // Derived from a capture: no conflict offers fewer than both actions yet, so this code can't be captured.
    withCode("decision-unknown", "PLAN_DECISION_UNKNOWN", "PLAN_DECISION_NOT_OFFERED"),
    // A conflict that is still undecided after the decisions were passed.
    "init-conflict",
  ];

  for (const second of stale) {
    assert.equal(
      typeof second === "string" ? readFixture(second).exitCode : second.exitCode,
      second === "init-conflict" ? 2 : 1,
    );
    const { questions, prompt } = conflictPrompt([...answers, ...answers]);

    const { context, runs, events } = await stage(t, {
      responses: ["init-conflict", second, "init-conflict", "init-conflict-decided"],
      prompt,
    });

    await setupTooling(context);
    assert.equal(runs.length, 4);
    assert.ok(runs[1].args.includes("--decision"));
    // The plan after a stale decision passes none.
    assert.ok(!runs[2].args.includes("--decision"));
    assert.ok(runs[3].args.includes("--decision"));
    assert.equal(questions.length, undecided.length * 2);
    assert.ok(!/--decision|--dry-run/.test(printed(events)));
  }

  // The plan after a stale decision finds nothing left to decide and completes.
  const settled = conflictPrompt(answers);

  const completes = await stage(t, {
    responses: ["init-conflict", "decision-unknown", "init-site-without-children"],
    overrides: { theme: noChild, plugin: noChild },
    prompt: settled.prompt,
  });

  await setupTooling(completes.context);
  assert.equal(completes.runs.length, 3);

  // The second attempt ends like the first, which is a tooling failure.
  const again = conflictPrompt([...answers, ...answers]);

  const fails = await stage(t, {
    responses: ["init-conflict", "decision-unknown", "init-conflict", "decision-unknown"],
    prompt: again.prompt,
  });

  await assert.rejects(
    setupTooling(fails.context),
    (error) => error instanceof ToolingError && error.kind === "conflicts",
  );
  assert.equal(fails.runs.length, 4);
  assert.equal(await appliedIn(fails.rootDir), undefined);
});

test("stopping at a conflict or running without a terminal asks for a rerun, and Ctrl+C is an interruption", async (t) => {
  const stopped = await stage(t, { responses: ["init-conflict"], prompt: conflictPrompt([stop]).prompt });

  await assert.rejects(setupTooling(stopped.context), (error) => {
    assert.ok(error instanceof ToolingError);
    assert.equal(error.kind, "conflicts");
    assert.match(error.message, /Rerun `devella install` in a terminal/);
    // The selections file is gone, so no Configra command would reach the same conflict.
    assert.doesNotMatch(error.message, /configra (init|update)|--decision|--on-conflict/);
    return true;
  });

  assert.equal(stopped.runs.length, 1);
  await assert.rejects(access(stopped.runs[0].file), { code: "ENOENT" });

  const asked = conflictPrompt([keep]);
  const noTerminal = await stage(t, { responses: ["init-conflict"], prompt: asked.prompt, interactive: false });

  await assert.rejects(
    setupTooling(noTerminal.context),
    (error) => error instanceof ToolingError && error.kind === "conflicts" && /in a terminal/.test(error.message),
  );

  assert.equal(asked.questions.length, 0);
  assert.equal(noTerminal.runs.length, 1);

  const interrupted = await stage(t, {
    responses: ["init-conflict"],
    prompt: async () => {
      throw new CancelledError(130);
    },
  });

  await assert.rejects(
    setupTooling(interrupted.context),
    (error) => error instanceof CancelledError && error.exitCode === 130,
  );
  await assert.rejects(access(interrupted.runs[0].file), { code: "ENOENT" });
});

test("a failed install names its package manager and reason and asks for a rerun of Devella, with no Configra command", async (t) => {
  for (const [name, manager] of [
    ["install-failed-npm", "npm"],
    ["install-failed-composer", "Composer"],
  ]) {
    const { context, rootDir, runs, events } = await stage(t, { responses: [name] });
    const failed = readFixture(name).phases.find((phase) => phase.status === "failed");

    await assert.rejects(setupTooling(context), (error) => {
      assert.ok(error instanceof ToolingError);
      assert.equal(error.kind, "dependencies");
      assert.ok(error.message.includes(`the ${manager} install failed. ${failed.message}`));
      assert.match(error.message, /Rerun `devella install`/);
      assert.doesNotMatch(`${printed(events)}\n${error.message}`, /configra (init|update|--)|`configra/);
      return true;
    });

    assert.equal(runs.length, 1);
    // Configra saved the selections before the install, so the record says what they hold.
    assert.deepEqual(await appliedIn(rootDir), { ".": appliedBoth });
  }
});

test("a failed install names the nested child it ran in, and a manager Devella doesn't know by Configra's name", async (t) => {
  const nested = readFixture("install-failed-nested");
  const failed = nested.phases.find((phase) => phase.status === "failed");

  assert.equal(failed.cwd, pluginPath);

  // Derived from the capture: no Configra release installs with another manager yet.
  const other = structuredClone(nested);

  other.phases.find((phase) => phase.status === "failed").manager = "pnpm";

  for (const [document, text] of [
    [nested, `the Composer install in ${pluginPath} failed.`],
    [other, `the pnpm install in ${pluginPath} failed.`],
  ]) {
    const { context } = await stage(t, { responses: [document] });

    await assert.rejects(setupTooling(context), (error) => {
      assert.equal(error.kind, "dependencies");
      assert.ok(error.message.includes(text), error.message);
      assert.ok(error.message.includes(failed.message));
      return true;
    });
  }
});

test("hooks that can't be activated stop Configra before it writes, and Devella says how to go on", async (t) => {
  const blocked = readFixture("hooks-blocked");
  const reasons = blocked.diagnostics.filter(({ code, severity }) => severity === "error" && code.startsWith("HOOKS_"));

  // Configra checks hook activation before it writes, so the document reports no finished phase.
  assert.equal(blocked.exitCode, 1);
  assert.ok(reasons.length > 0);
  assert.ok(!(blocked.phases ?? []).some((phase) => phase.status === "done"));
  const { context, rootDir, events } = await stage(t, {
    overrides: { theme: noChild, plugin: noChild },
    responses: ["hooks-blocked"],
  });

  await assert.rejects(setupTooling(context), (error) => {
    assert.ok(error instanceof ToolingError);
    assert.equal(error.kind, "hooks");
    assert.match(error.message, /stopped before it set up the tooling for the site/);
    assert.match(error.message, /answer no to the Git hooks question, then rerun `devella install`/);
    return true;
  });

  // Configra's own explanation is printed above the failure.
  for (const { message } of reasons) assert.ok(printed(events).includes(message));

  assert.equal(await appliedIn(rootDir), undefined);
});

test("results are classified from their fields, with the handled codes read before the exit code", () => {
  /**
   * Classify a captured document.
   *
   * @param {string} name Fixture name.
   * @returns {object} The classification.
   */
  const classify = (name) => {
    const document = readFixture(name);

    return classifyResult(document, document.exitCode);
  };

  for (const name of ["init-site", "init-site-without-children", "update-unchanged", "update-merged"]) {
    assert.deepEqual(classify(name), { kind: "done" }, name);
  }

  for (const name of ["init-conflict-decided", "update-conflict-decided", "update-after-failed-npm"]) {
    assert.deepEqual(classify(name), { kind: "done" }, name);
  }

  for (const name of ["init-conflict", "update-conflict"]) {
    const { conflicts, exitCode, status } = readFixture(name);

    assert.equal(exitCode, 2);
    assert.equal(status, "conflicts");
    assert.deepEqual(classify(name), { kind: "conflicts", undecided: conflicts });
  }

  for (const [name, manager, cwd] of [
    ["install-failed-npm", "npm"],
    ["install-failed-composer", "composer"],
    ["install-failed-nested", "composer", pluginPath],
  ]) {
    const { message } = readFixture(name).phases.find((phase) => phase.status === "failed");

    assert.deepEqual(classify(name), { kind: "dependencies", manager, ...(cwd ? { cwd } : {}), message }, name);
  }

  assert.deepEqual(classify("competing-retained"), { kind: "failed" });
  assert.equal(readFixture("state-newer").exitCode, 1);
  assert.equal(classify("state-newer").kind, "newer-state");
  assert.deepEqual(classify("hooks-blocked"), { kind: "hooks-blocked" });

  // A hook failure after the files were written is told apart by its phase.
  const activation = {
    ...readFixture("init-site"),
    phases: [
      { phase: "apply", status: "done" },
      { phase: "activate-hooks", status: "failed", message: "It failed." },
    ],
  };

  assert.deepEqual(classifyResult(activation, 1), { kind: "hooks" });
  assert.equal(readFixture("decision-unknown").exitCode, 1);
  assert.deepEqual(classify("decision-unknown"), { kind: "stale-decision" });

  // Derived from a capture: an unexpected failure inside Configra still prints one document, with exit code 1.
  const internal = withCode("decision-unknown", "PLAN_DECISION_UNKNOWN", "INTERNAL_ERROR");

  assert.deepEqual(classifyResult(internal, 1), { kind: "failed" });
});

test("output that isn't a version 1 document is a tooling failure, and an interrupted run is an interruption", async (t) => {
  const notJson = await stage(t, {
    responses: [{ stdout: "npm warn\nnot a document", stderr: "It broke.", exitCode: 1 }],
  });

  await assert.rejects(setupTooling(notJson.context), (error) => {
    assert.ok(error instanceof ToolingError);
    assert.match(error.message, /didn't print the JSON document/);
    assert.match(error.message, /It broke\./);
    return true;
  });

  const otherVersion = await stage(t, { responses: [{ ...readFixture("init-site"), version: 2 }] });

  await assert.rejects(
    setupTooling(otherVersion.context),
    (error) => error instanceof ToolingError && /version 2/.test(error.message),
  );
  assert.equal(await appliedIn(otherVersion.rootDir), undefined);

  const internal = await stage(t, {
    responses: [withCode("decision-unknown", "PLAN_DECISION_UNKNOWN", "INTERNAL_ERROR")],
  });

  await assert.rejects(
    setupTooling(internal.context),
    (error) => error instanceof ToolingError && error.kind === "failed",
  );

  const interrupted = await stage(t, { responses: [{ stdout: "", stderr: "", exitCode: 130 }] });

  await assert.rejects(
    setupTooling(interrupted.context),
    (error) => error instanceof CancelledError && error.exitCode === 130,
  );
});

test("the root files are formatted with the project's Prettier after the record is written", async (t) => {
  /**
   * Put a Prettier package and Devella's root files in a project.
   *
   * @param {string} rootDir Project directory.
   * @returns {Promise<string>} The Prettier entry file.
   */
  const installPrettier = async (rootDir) => {
    await mkdir(path.join(rootDir, "node_modules/prettier/bin"), { recursive: true });
    await writeFile(path.join(rootDir, "node_modules/prettier/package.json"), '{ "bin": "./bin/prettier.cjs" }');
    await writeFile(path.join(rootDir, "composer.json"), "{}\n");

    return path.join(rootDir, "node_modules/prettier/bin/prettier.cjs");
  };

  let recordAtFormat;

  const formatted = await stage(t, {
    responses: ["init-site"],
    other: async (command, args, { cwd }) => {
      recordAtFormat = await appliedIn(cwd);

      return {};
    },
  });

  const entry = await installPrettier(formatted.rootDir);

  await setupTooling(formatted.context);
  const others = formatted.calls.filter(({ command, args }) => !isConfigraRun(command, args));

  // `wp-cli.yml` doesn't exist here, so it isn't passed.
  assert.deepEqual(
    others.map(({ command, args }) => [command, ...args]),
    [[process.execPath, entry, "--write", "composer.json", configFilename]],
  );

  assert.equal(others[0].options.cwd, formatted.rootDir);
  assert.deepEqual(recordAtFormat, { ".": appliedBoth });
  assert.ok(!formatted.calls.some(({ command }) => command === "npx" || command === "prettier"));

  /**
   * Check that a saved value holds no array, at any depth.
   *
   * @param {*} value Saved value.
   * @returns {boolean} Whether no array was found.
   */
  const withoutArrays = (value) =>
    !Array.isArray(value) && (!value || typeof value !== "object" || Object.values(value).every(withoutArrays));

  assert.ok(withoutArrays(JSON.parse(await readConfigText(formatted.rootDir))));

  // Without Prettier in the target, or with it removed from the saved tools, the pass is skipped without a warning.
  const notInstalled = await stage(t, { responses: ["init-site"] });

  await setupTooling(notInstalled.context);
  assert.equal(notInstalled.calls.filter(({ command, args }) => !isConfigraRun(command, args)).length, 0);

  const notSelected = await stage(t, { applied: { ".": appliedBoth }, responses: ["update-unchanged"] });
  const saved = savedSiteSelections();

  await installPrettier(notSelected.rootDir);
  await saveSelections(notSelected.rootDir, { ...saved, tools: saved.tools.filter((tool) => tool !== "prettier") });
  await setupTooling(notSelected.context);
  assert.equal(notSelected.calls.filter(({ command, args }) => !isConfigraRun(command, args)).length, 0);

  for (const { events } of [notInstalled, notSelected]) {
    assert.ok(!events.some(([name, message]) => name === "warn" && /Prettier/.test(message)));
  }

  // A Prettier that runs and fails is a warning, and the tooling still counts as set up.
  const failing = await stage(t, {
    responses: ["init-site"],
    other: () => ({ exitCode: 2, stderr: "Invalid configuration." }),
  });

  await installPrettier(failing.rootDir);
  assert.deepEqual(await setupTooling(failing.context), { ran: true });
  assert.ok(
    failing.events.some(
      ([name, message]) => name === "warn" && /Prettier couldn't format .*Invalid configuration\./.test(message),
    ),
  );
});

test("the stage is skipped when tooling is off or Configra isn't found", async (t) => {
  const off = await stage(t, { overrides: { tooling: { enabled: false } }, applied: { ".": appliedBoth } });

  await saveSelections(off.rootDir, savedSiteSelections());
  assert.deepEqual(await setupTooling(off.context), { ran: false });
  assert.equal(off.calls.length, 0);
  // Turning tooling off leaves the existing tooling files and the record in place.
  assert.deepEqual(await appliedIn(off.rootDir), { ".": appliedBoth });
  await access(path.join(off.rootDir, ".configra/config.json"));

  const notFound = await stage(t, { configra: null });

  assert.deepEqual(await setupTooling(notFound.context), { ran: false });
  assert.equal(notFound.calls.length, 0);
});

test("the applied record survives a failure before apply, so a removed child is still removed on the next run", async (t) => {
  const { context, rootDir, runs } = await stage(t, {
    overrides: { plugin: noChild },
    applied: { ".": appliedBoth },
    responses: ["hooks-blocked", "update-merged"],
  });

  await saveSelections(rootDir, savedSiteSelections());
  await assert.rejects(setupTooling(context), ToolingError);
  assert.deepEqual(await appliedIn(rootDir), { ".": appliedBoth });
  await setupTooling(context);

  for (const run of runs) assert.deepEqual(run.selections.packages, [themePath]);

  assert.deepEqual((await appliedIn(rootDir))["."].children, { [themePath]: themeValues });
  // The record's write is an extra save, and it never creates the numbered backup.
  assert.ok(!(await readdir(rootDir)).some((file) => file.endsWith(".bak")));
});

test("a child added in a run whose install failed is removed again when the user drops it before the retry", async (t) => {
  const themeOnly = { scope: "Site", commitMessages: "plain", children: { [themePath]: themeValues } };
  const adding = await stage(t, { applied: { ".": themeOnly }, responses: ["install-failed-composer"] });
  const saved = savedSiteSelections();

  saved.packages = [themePath];
  delete saved.wordpress.packages[pluginPath];
  await saveSelections(adding.rootDir, saved);
  await assert.rejects(setupTooling(adding.context), ToolingError);

  // The apply phase finished, so Configra's saved selections hold the plugin, and the record says it's Devella's.
  const record = await appliedIn(adding.rootDir);

  assert.deepEqual(record, { ".": appliedBoth });

  const retry = await stage(t, {
    overrides: { plugin: noChild },
    applied: record,
    responses: ["update-merged"],
  });

  await saveSelections(retry.rootDir, adding.runs[0].selections);
  await setupTooling(retry.context);
  assert.deepEqual(retry.runs[0].selections.packages, [themePath]);
});

test("a removed child's override goes with it only when it holds nothing but Configra's project", () => {
  const settings = normalizeSettings(
    savedSettings({ wordpress: { projectType: "Both" }, theme, plugin: noChild, git: { enabled: true }, tooling }),
    "/tmp/test-site",
    { git: { root: null }, configra: true },
  );

  const target = { path: ".", preset: "wordpress-site", children: { [themePath]: themeValues }, gitRoot: true };
  const themeEntry = { project: "wordpress-theme", php: { phpstanLevel: 6 } };

  for (const [entry, kept] of [
    [{ project: "wordpress-plugin" }, false],
    [{ project: "wordpress-plugin", php: { phpstanLevel: 5 } }, true],
  ]) {
    const saved = { ...savedSiteSelections(), overrides: { [pluginPath]: entry, [themePath]: themeEntry } };
    const merged = mergeSelections(saved, target, settings, appliedBoth);

    assert.deepEqual(merged.packages, [themePath]);
    assert.deepEqual(merged.overrides, { ...(kept ? { [pluginPath]: entry } : {}), [themePath]: themeEntry });
    assert.deepEqual(validate(readFixture("schemas/config.v1"), merged), []);
  }
});

test("Devella's slugs fit Configra's package paths, and its own minimums equal Configra's", () => {
  // Configra accepts letters, digits, spaces, `.`, `_`, and `-` in each part of a package path.
  const packagePath = /^[A-Za-z0-9 ._-]+(?:\/[A-Za-z0-9 ._-]+)*$/;

  for (const slug of ["a", "my-theme", "theme2", "a-b-c-9", "0day"]) {
    assert.equal(validateSlug(slug), true);
    assert.match(`wp-content/themes/${slug}`, packagePath);
    assert.match(`wp-content/plugins/${slug}`, packagePath);
  }

  // Devella's rule allows nothing outside that set.
  for (const character of ["/", "+", "$", "'", '"', "*", "!", "(", "[", "{", ",", "é", "@", "#", "&", "="]) {
    assert.notEqual(validateSlug(`my${character}theme`), true, character);
  }

  const { minimums } = readFixture("version");

  assert.equal(compareVersions(minimumVersions.node, minimums.node), 0);
  assert.equal(compareVersions(minimumVersions.git, minimums.git), 0);
});
