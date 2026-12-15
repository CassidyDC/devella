/**
 * Git Tests
 * @file Verify Git root detection, repository initialization, `.gitignore` merging, and the Git preflight check.
 */

import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { normalizeSettings } from "../../src/config/normalize.js";
import { saveAppliedTooling } from "../../src/config/store.js";
import {
  findGitRoot,
  gitignoreEnd,
  gitignoreEntries,
  gitignoreStart,
  setupGit,
  siteChildren,
  standaloneChildren,
  updateGitignore,
} from "../../src/install/git.js";
import { preflight } from "../../src/install/preflight.js";
import { commandRunner, recordingReporter, savedSettings, temporaryProject } from "../fixtures/project.js";

const children = {
  wordpress: { projectType: "Both" },
  theme: {
    custom: true,
    useNamespace: true,
    customName: "My Theme",
    customSlug: "my-theme",
    customNamespace: "CassidyDC\\MyTheme",
  },
  plugin: {
    custom: true,
    useNamespace: false,
    customName: "My Plugin",
    customSlug: "my-plugin",
    customFunctionPrefix: "my_plugin_",
  },
  git: { enabled: true },
};

/**
 * Build a Git stage context whose `git init` creates the `.git` directory, as Git would.
 *
 * @param {string} rootDir Project directory.
 * @param {object} [overrides=children] Values to override in the standard saved settings.
 * @param {{environment?: object, tracked?: string}} [options={}] The wizard's environment, and what `git ls-files` prints.
 * @returns {object} Git stage context with recorded calls and reporter events.
 */
function context(rootDir, overrides = children, { environment, tracked = "" } = {}) {
  const { events, reporter } = recordingReporter();

  const runner = commandRunner(async (command, args, { cwd }) => {
    if (command === "git" && args[0] === "init") await mkdir(path.join(cwd, ".git"));
    if (command === "git" && args[0] === "ls-files") return { stdout: tracked };
    return args[0] === "list" ? { stdout: '{"raw":[]}' } : {};
  });

  const settings = normalizeSettings(savedSettings(overrides), rootDir, environment);

  return { rootDir, settings, reporter, events, ...runner };
}

const themePath = "wp-content/themes/my-theme";
const pluginPath = "wp-content/plugins/my-plugin";

/**
 * Build a Git stage context for a standalone tooling scope, with the custom directories in place.
 *
 * @param {string} rootDir Project directory.
 * @param {string} scope Tooling scope.
 * @param {{gitRoot?: string|null, tracked?: string}} [options={}] The Git root the wizard found, and what `git ls-files` prints.
 * @returns {Promise<object>} Git stage context with recorded calls and reporter events.
 */
async function standaloneContext(rootDir, scope, { gitRoot = null, tracked } = {}) {
  for (const child of [themePath, pluginPath]) await mkdir(path.join(rootDir, child), { recursive: true });

  return context(
    rootDir,
    { ...children, tooling: { enabled: true, scope, hooks: true, commitMessages: "Plain" } },
    { environment: { git: { root: gitRoot }, configra: true }, tracked },
  );
}

/**
 * List the recorded Git commands with their working directories, relative to the project.
 *
 * @param {object} ctx Git stage context.
 * @returns {string[][]} Each command's arguments, then its directory.
 */
const gitCalls = (ctx) =>
  ctx.calls.map(({ args, options }) => [...args, path.relative(ctx.rootDir, options.cwd) || "."]);

/**
 * Read the project's `.gitignore`.
 *
 * @param {string} rootDir Project directory.
 * @returns {Promise<string>} File contents.
 */
const gitignore = (rootDir) => readFile(path.join(rootDir, ".gitignore"), "utf8");

test("the .git lookup finds the nearest root from the project or a child, without a git binary", async (t) => {
  const outer = await temporaryProject(t);
  const child = path.join(outer, "wp-content/themes/my-theme");

  assert.equal(await findGitRoot(outer), null);
  await mkdir(path.join(outer, ".git"));
  await mkdir(child, { recursive: true });
  assert.equal(await findGitRoot(outer), outer);
  assert.equal(await findGitRoot(child), outer);
  // A .git file, as in a worktree or submodule, marks a root too.
  await writeFile(path.join(child, ".git"), "gitdir: elsewhere");
  assert.equal(await findGitRoot(child), child);
});

test("a new site repository gets the site .gitignore, and a rerun keeps the repository and file", async (t) => {
  const rootDir = await temporaryProject(t);
  const ctx = context(rootDir);

  assert.deepEqual(await setupGit(ctx), { repositoryRoot: true, children: {}, moving: {} });
  assert.deepEqual(
    ctx.calls.map(({ command, args, options }) => [command, ...args, options.cwd]),
    [["git", "init", rootDir]],
  );

  assert.equal(
    await gitignore(rootDir),
    [
      gitignoreStart,
      "/wordpress/",
      "/vendor/",
      "/wp-content/uploads/",
      "/wp-content/logs/",
      "/wp-content/ai1wm-backups/",
      "/wp-content/themes/*",
      "!/wp-content/themes/my-theme/",
      "/wp-content/plugins/*",
      "!/wp-content/plugins/my-plugin/",
      "/wp-config.php",
      "/wp-config-ddev.php",
      "/devella-config_*.bak",
      gitignoreEnd,
      "",
    ].join("\n"),
  );

  const first = await gitignore(rootDir);

  ctx.calls.length = 0;
  assert.deepEqual(await setupGit(ctx), { repositoryRoot: true, children: {}, moving: {} });
  assert.equal(ctx.calls.length, 0);
  assert.equal(await gitignore(rootDir), first);

  // DDEV's own wp-config.php stays ignored once it exists, and a project's own file is tracked.
  const wpConfig = path.join(rootDir, "wp-config.php");

  await writeFile(wpConfig, "<?php\n/**\n * #ddev-generated: Automatically generated WordPress settings file.\n */\n");
  await setupGit(ctx);
  assert.equal(await gitignore(rootDir), first);
  await writeFile(wpConfig, "<?php\n");
  await setupGit(ctx);
  assert.equal(await gitignore(rootDir), first.replace("/wp-config.php\n", ""));
});

test("an existing .gitignore keeps the user's lines and order, and Devella's block follows its children", async () => {
  const settings = normalizeSettings(savedSettings({ ...children, plugin: { custom: false } }), "/tmp/test-site");
  const existing = "# Mine\r\n/vendor/\r\n*.log\r\n";
  const first = updateGitignore(existing, gitignoreEntries(settings));

  assert.ok(first.startsWith(existing + "\r\n" + gitignoreStart + "\r\n/wordpress/\r\n/wp-content/uploads/"));
  assert.equal(first.split("\r\n").filter((line) => line === "/vendor/").length, 1);
  assert.ok(!/(?<!\r)\n/.test(first));

  // Configra appends its own lines after the block; a child added later changes only the block.
  const withConfigra = first + "node_modules/\r\n";
  const second = updateGitignore(
    withConfigra,
    gitignoreEntries({ ...settings, plugin: { custom: true, customSlug: "new-plugin" } }),
  );

  assert.ok(second.startsWith(existing));
  assert.ok(second.endsWith(`${gitignoreEnd}\r\nnode_modules/\r\n`));
  assert.ok(second.includes("/wp-content/plugins/*\r\n!/wp-content/plugins/new-plugin/\r\n"));
  assert.equal(
    updateGitignore(second, gitignoreEntries({ ...settings, plugin: { custom: true, customSlug: "new-plugin" } })),
    second,
  );
});

test("a project inside a larger repository isn't initialized, and hooks are reported unavailable", async (t) => {
  const outer = await temporaryProject(t);
  const rootDir = path.join(outer, "site");

  await mkdir(path.join(outer, ".git"));
  await mkdir(rootDir);
  const ctx = context(rootDir);

  assert.deepEqual(await setupGit(ctx), { repositoryRoot: false, children: {}, moving: {} });
  assert.equal(ctx.calls.length, 0);
  assert.match(await gitignore(rootDir), /!\/wp-content\/themes\/my-theme\//);
  assert.match(
    ctx.events.find(([type]) => type === "warn")[1],
    /inside the Git repository .* hooks can't be activated/,
  );
});

test("declining Git writes nothing, and an existing repository root isn't initialized again", async (t) => {
  const declined = await temporaryProject(t);
  const ctx = context(declined, { ...children, git: { enabled: false } });

  assert.deepEqual(await setupGit(ctx), { repositoryRoot: false, children: {}, moving: {} });
  assert.deepEqual(await readdir(declined), []);
  const existing = await temporaryProject(t);

  await mkdir(path.join(existing, ".git"));
  const rerun = context(existing, { ...children, git: {} });

  assert.deepEqual(await setupGit(rerun), { repositoryRoot: true, children: {}, moving: {} });
  assert.equal(rerun.calls.length, 0);
  assert.match(await gitignore(existing), /\/vendor\//);
});

test("each standalone child gets its own repository, and the site's .gitignore ignores it", async (t) => {
  const rootDir = await temporaryProject(t);
  const ctx = await standaloneContext(rootDir, "Standalone theme and plugin");

  assert.deepEqual(siteChildren(ctx.settings), []);
  assert.deepEqual(
    standaloneChildren(ctx.settings).map((child) => child.path),
    [themePath, pluginPath],
  );

  assert.deepEqual(await setupGit(ctx), {
    repositoryRoot: true,
    children: { [themePath]: true, [pluginPath]: true },
    moving: {},
  });
  // The site's repository was created in this run, so it can't track a child yet and isn't asked.
  assert.deepEqual(gitCalls(ctx), [
    ["init", "."],
    ["init", themePath],
    ["init", pluginPath],
  ]);

  const block = await gitignore(rootDir);

  assert.ok(block.includes("/wp-content/themes/*\n/wp-content/plugins/*\n"));
  assert.ok(!block.includes("!/wp-content/"));

  // A rerun finds each repository and only checks that the site's repository doesn't track the children.
  ctx.calls.length = 0;
  assert.deepEqual(await setupGit(ctx), {
    repositoryRoot: true,
    children: { [themePath]: true, [pluginPath]: true },
    moving: {},
  });
  assert.deepEqual(gitCalls(ctx), [
    ["ls-files", "--", themePath, "."],
    ["ls-files", "--", pluginPath, "."],
  ]);
  assert.ok(!ctx.events.some(([name]) => name === "warn"));
  assert.equal(await gitignore(rootDir), block);
});

test("a child that becomes standalone leaves the site's .gitignore, and files the site still tracks are reported", async (t) => {
  const rootDir = await temporaryProject(t);
  const site = context(rootDir);

  await setupGit(site);
  assert.match(await gitignore(rootDir), /!\/wp-content\/plugins\/my-plugin\//);

  // The theme stays a site child, and the plugin moves out with files the site's repository committed earlier.
  const moved = await standaloneContext(rootDir, "Standalone plugin", {
    gitRoot: rootDir,
    tracked: `${pluginPath}/my-plugin.php\n`,
  });

  assert.deepEqual(
    siteChildren(moved.settings).map((child) => child.path),
    [themePath],
  );
  assert.deepEqual(await setupGit(moved), { repositoryRoot: true, children: { [pluginPath]: true }, moving: {} });
  assert.deepEqual(gitCalls(moved), [
    ["init", pluginPath],
    ["ls-files", "--", pluginPath, "."],
  ]);

  const block = await gitignore(rootDir);

  assert.match(block, /!\/wp-content\/themes\/my-theme\//);
  assert.ok(!block.includes("!/wp-content/plugins/my-plugin/"));
  const warnings = moved.events.filter(([name]) => name === "warn").map(([, message]) => message);

  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /still tracks files in wp-content\/plugins\/my-plugin/);
  assert.ok(warnings[0].includes("`git rm -r --cached wp-content/plugins/my-plugin`"));
});

test("a child that the site's tooling still selects keeps its place until the tooling stage moves it", async (t) => {
  const both = { [themePath]: {}, [pluginPath]: {} };

  for (const [selections, recorded, moving] of [
    // Devella added the plugin, or no record says otherwise.
    [{ packages: [themePath, pluginPath] }, both, "deferred"],
    [{ packages: [pluginPath] }, undefined, "deferred"],
    // The user added the plugin through Configra.
    [{ packages: [themePath, pluginPath] }, { [themePath]: {} }, "refused"],
    // An unreadable file can't show that the plugin may move.
    ["{ not json", both, "deferred"],
    // The site's tooling doesn't select the plugin anymore, or never did.
    [{ packages: [themePath] }, both, null],
    [{}, undefined, null],
  ]) {
    const rootDir = await temporaryProject(t);

    await setupGit(context(rootDir));
    const before = await gitignore(rootDir);
    const ctx = await standaloneContext(rootDir, "Standalone plugin", { gitRoot: rootDir });

    await mkdir(path.join(rootDir, ".configra"));
    await writeFile(
      path.join(rootDir, ".configra/config.json"),
      typeof selections === "string" ? selections : JSON.stringify(selections),
    );

    if (recorded) await saveAppliedTooling(rootDir, ".", { scope: "Site", children: recorded });

    const result = await setupGit(ctx);

    if (moving) {
      assert.deepEqual(result, { repositoryRoot: true, children: {}, moving: { [pluginPath]: moving } });
      assert.equal(ctx.calls.length, 0);
      assert.equal(await gitignore(rootDir), before);
    } else {
      assert.deepEqual(result, { repositoryRoot: true, children: { [pluginPath]: true }, moving: {} });
      assert.ok(!(await gitignore(rootDir)).includes(`!/${pluginPath}/`));
    }
  }
});

test("a directory with its own repository stays ignored after a move back to the site, or with tooling off", async (t) => {
  for (const tooling of [
    { enabled: true, scope: "Site", hooks: true, commitMessages: "Plain" },
    { enabled: true, scope: "Standalone theme", hooks: true, commitMessages: "Plain" },
    { enabled: false },
  ]) {
    const rootDir = await temporaryProject(t);

    await setupGit(await standaloneContext(rootDir, "Standalone plugin"));
    assert.ok(!(await gitignore(rootDir)).includes(`!/${pluginPath}/`));

    const back = context(
      rootDir,
      { ...children, tooling },
      { environment: { git: { root: rootDir }, configra: true }, tracked: `${pluginPath}/my-plugin.php\n` },
    );

    await setupGit(back);
    assert.ok(!(await gitignore(rootDir)).includes(`!/${pluginPath}/`));
    assert.ok(
      back.events.some(([name, message]) => name === "warn" && message.includes(`git rm -r --cached ${pluginPath}`)),
    );
  }
});

test("a standalone child is initialized inside a larger repository, and a linked one is left alone", async (t) => {
  const outer = await temporaryProject(t);
  const rootDir = path.join(outer, "site");

  await mkdir(path.join(outer, ".git"));
  await mkdir(rootDir);
  const inside = await standaloneContext(rootDir, "Standalone theme", { gitRoot: outer });

  assert.deepEqual(await setupGit(inside), { repositoryRoot: false, children: { [themePath]: true }, moving: {} });
  assert.deepEqual(gitCalls(inside), [
    ["init", themePath],
    ["ls-files", "--", themePath, "."],
  ]);
  assert.equal(await findGitRoot(path.join(rootDir, themePath)), path.join(rootDir, themePath));

  const linked = await temporaryProject(t);
  const elsewhere = path.join(linked, "elsewhere");

  await mkdir(elsewhere);
  await mkdir(path.join(linked, "wp-content/plugins"), { recursive: true });
  await symlink(elsewhere, path.join(linked, pluginPath));

  const ctx = context(
    linked,
    { ...children, theme: { custom: false }, tooling: { enabled: true, scope: "Standalone plugin", hooks: false } },
    { environment: { git: { root: null }, configra: true } },
  );

  assert.deepEqual(await setupGit(ctx), { repositoryRoot: true, children: {}, moving: {} });
  assert.deepEqual(gitCalls(ctx), [["init", "."]]);
  assert.deepEqual(await readdir(elsewhere), []);
  assert.ok(
    ctx.events.some(
      ([name, message]) => name === "warn" && /is a symbolic link, so Devella leaves it alone/.test(message),
    ),
  );
});

test("Git's own matching tracks site children and ignores third-party code", async (t) => {
  const rootDir = await temporaryProject(t);
  const exec = promisify(execFile);

  try {
    await exec("git", ["init", "-q"], { cwd: rootDir });
  } catch {
    t.skip("git is not installed");
    return;
  }

  // Ray is on, so its connection file, which holds this machine's project path, is ignored too.
  const settings = normalizeSettings(savedSettings({ ...children, ddev: { spatieRay: true } }), rootDir);

  assert.ok(gitignoreEntries(settings).includes("/ray.php"));
  assert.ok(!gitignoreEntries(normalizeSettings(savedSettings(children), rootDir)).includes("/ray.php"));
  await writeFile(path.join(rootDir, ".gitignore"), updateGitignore(null, gitignoreEntries(settings)));

  /**
   * Ask Git whether a path is ignored.
   *
   * @param {string} relative Project-relative path.
   * @returns {Promise<boolean>} Whether Git ignores it.
   */
  const ignored = (relative) =>
    exec("git", ["check-ignore", "-q", relative], { cwd: rootDir }).then(
      () => true,
      (error) => (error.code === 1 ? false : Promise.reject(error)),
    );

  for (const relative of [
    "wordpress/index.php",
    "vendor/autoload.php",
    "wp-content/themes/twentytwentysix/style.css",
    "wp-content/plugins/akismet/akismet.php",
    "wp-content/uploads/a.jpg",
    "wp-config.php",
    "wp-config-ddev.php",
    "ray.php",
    "devella-config_000.bak",
  ])
    assert.equal(await ignored(relative), true, relative);

  for (const relative of [
    "wp-content/themes/my-theme/style.css",
    "wp-content/plugins/my-plugin/my-plugin.php",
    "devella-config.json",
    "composer.json",
  ])
    assert.equal(await ignored(relative), false, relative);

  // A standalone child is ignored like third-party code, so the site's repository never sees the one inside it.
  const standalone = normalizeSettings(
    savedSettings({ ...children, tooling: { enabled: true, scope: "Standalone plugin", hooks: false } }),
    rootDir,
    { git: { root: null }, configra: true },
  );

  await writeFile(path.join(rootDir, ".gitignore"), updateGitignore(null, gitignoreEntries(standalone)));
  assert.equal(await ignored("wp-content/plugins/my-plugin/my-plugin.php"), true);
  assert.equal(await ignored("wp-content/themes/my-theme/style.css"), false);
});

test("preflight checks Git 2.0 only when Git setup is on", async (t) => {
  const rootDir = await temporaryProject(t);
  const on = context(rootDir);

  await preflight(on);
  assert.ok(on.calls.some(({ command, args }) => command === "git" && args[0] === "--version"));

  const old = commandRunner((command, args) =>
    command === "git" ? { stdout: "git version 1.9.5\n" } : args[0] === "list" ? { stdout: '{"raw":[]}' } : {},
  );

  await assert.rejects(preflight({ ...on, runCommand: old.runCommand }), /Git 2\.0\.0 or later/);
  const off = context(rootDir, { ...children, git: { enabled: false } });

  await preflight(off);
  assert.ok(!off.calls.some(({ command }) => command === "git"));
});
