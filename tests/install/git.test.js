/**
 * Git Tests
 * @file Verify Git root detection, repository initialization, `.gitignore` merging, and the Git preflight check.
 */

import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { normalizeSettings } from "../../src/config/normalize.js";
import {
  findGitRoot,
  gitignoreEnd,
  gitignoreEntries,
  gitignoreStart,
  setupGit,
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
 * @returns {object} Git stage context with recorded calls and reporter events.
 */
function context(rootDir, overrides = children) {
  const { events, reporter } = recordingReporter();

  const runner = commandRunner(async (command, args, { cwd }) => {
    if (command === "git" && args[0] === "init") await mkdir(path.join(cwd, ".git"));
    return args[0] === "list" ? { stdout: '{"raw":[]}' } : {};
  });

  return { rootDir, settings: normalizeSettings(savedSettings(overrides), rootDir), reporter, events, ...runner };
}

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

  assert.deepEqual(await setupGit(ctx), { repositoryRoot: true });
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
      "/wp-config-ddev.php",
      "/devella-config_*.bak",
      gitignoreEnd,
      "",
    ].join("\n"),
  );

  const first = await gitignore(rootDir);

  ctx.calls.length = 0;
  assert.deepEqual(await setupGit(ctx), { repositoryRoot: true });
  assert.equal(ctx.calls.length, 0);
  assert.equal(await gitignore(rootDir), first);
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

  assert.deepEqual(await setupGit(ctx), { repositoryRoot: false });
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

  assert.deepEqual(await setupGit(ctx), { repositoryRoot: false });
  assert.deepEqual(await readdir(declined), []);
  const existing = await temporaryProject(t);

  await mkdir(path.join(existing, ".git"));
  const rerun = context(existing, { ...children, git: {} });

  assert.deepEqual(await setupGit(rerun), { repositoryRoot: true });
  assert.equal(rerun.calls.length, 0);
  assert.match(await gitignore(existing), /\/vendor\//);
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
    "wp-config.php",
  ])
    assert.equal(await ignored(relative), false, relative);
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
