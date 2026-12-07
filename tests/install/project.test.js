/**
 * Project Preparation Tests
 * @file Verify preflight checks, filesystem setup, and generated project files.
 */

import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { normalizeSettings } from "../../src/config/normalize.js";
import { preflight } from "../../src/install/preflight.js";
import { prepareFilesystem } from "../../src/install/filesystem.js";
import { prepareComposer } from "../../src/install/integrations/composer.js";
import { renderIndex, renderWpCli } from "../../src/install/templates/wordpress.js";
import { renderRay } from "../../src/install/templates/ray.js";
import { assertProjectPath, projectRelativePath } from "../../src/system/paths.js";
import { byteOrderMark, stringifyJson } from "../../src/system/json.js";
import { configFilename, parseConfig, saveConfig } from "../../src/config/store.js";
import { commandRunner, recordingReporter, savedSettings, temporaryProject } from "../fixtures/project.js";

/**
 * Create a standard installation context rooted in a temporary project.
 *
 * @param {import("node:test").TestContext} t Active test context for cleanup registration.
 * @param {object} [overrides] Values to override in the standard saved settings.
 * @returns {Promise<object>} Test context with temporary root, normalized settings, runner, and reporter.
 */
async function context(t, overrides) {
  const rootDir = await temporaryProject(t);

  return {
    rootDir,
    settings: normalizeSettings(savedSettings(overrides), rootDir),
    reporter: recordingReporter().reporter,
    ...commandRunner(),
  };
}

test("preflight probes dependencies without creating project files", async (t) => {
  const ctx = await context(t);

  await preflight(ctx);
  assert.deepEqual(await readdir(ctx.rootDir), []);
  assert.deepEqual(
    ctx.calls.map(({ command, args }) => [command, ...args]),
    [
      ["ddev", "--version"],
      ["composer", "--version"],
      ["php", "--version"],
      ["docker", "--version"],
      ["docker", "info"],
      ["ddev", "list", "--json-output"],
    ],
  );

  assert.ok(ctx.calls.every(({ options }) => options.cwd === ctx.rootDir));
});

test("preflight requires PHP 8.4 on the host before writes, reading the version line past a startup warning", async (t) => {
  for (const [output, passes] of [
    ["PHP 8.3.28 (cli) (built: Nov 18 2026 10:00:00) (NTS)", false],
    ["PHP 8.4.0 (cli) (built: Nov 21 2024 10:00:00) (NTS)", true],
    ['PHP Warning:  Module "x 9.9.9" is already loaded in Unknown on line 0\nPHP 8.3.28 (cli)', false],
    ["Warning: version 7.0.0 of something\nPHP 8.5.1 (cli) (built: Dec  1 2026 10:00:00) (NTS)", true],
    ["", false],
  ]) {
    const ctx = await context(t);
    const { runCommand } = commandRunner((command, args) =>
      command === "php" ? { stdout: `${output}\n` } : args[0] === "list" ? { stdout: '{"raw":[]}' } : {},
    );

    if (passes) await preflight({ ...ctx, runCommand });
    else await assert.rejects(preflight({ ...ctx, runCommand }), /PHP 8\.4\.0 or later is required on the host/);

    assert.deepEqual(await readdir(ctx.rootDir), []);
  }
});

test("unavailable Docker fails with an actionable message before writes", async (t) => {
  const ctx = await context(t);
  const { runCommand } = commandRunner((command, args) => {
    if (args[0] === "info") throw new Error("daemon down");
  });

  await assert.rejects(preflight({ ...ctx, runCommand }), /Start your Docker provider/);
  assert.deepEqual(await readdir(ctx.rootDir), []);
});

test("a DDEV project registered elsewhere cannot be stopped or reused", async (t) => {
  const ctx = await context(t);
  const otherRoot = await temporaryProject(t);

  const { calls, runCommand } = commandRunner((command, args) =>
    args[0] === "list"
      ? {
          stdout: JSON.stringify({ raw: [{ name: "test-site", approot: otherRoot }] }),
        }
      : {},
  );

  await assert.rejects(preflight({ ...ctx, runCommand }), /different directory/);
  assert.deepEqual(await readdir(ctx.rootDir), []);
  assert.ok(!calls.some(({ args }) => args[0] === "stop"));
});

test("a registered project in the same directory is available for configuration recovery", async (t) => {
  const ctx = await context(t);

  const { runCommand } = commandRunner((command, args) =>
    args[0] === "list"
      ? {
          stdout: JSON.stringify({ raw: [{ name: "test-site", approot: ctx.rootDir }] }),
        }
      : {},
  );
  assert.equal((await preflight({ ...ctx, runCommand })).registeredProject, true);
});

test("conflicting bootstrap files, Composer settings, and YAML are preserved", async (t) => {
  for (const [name, content] of [
    ["index.php", "<?php echo 'custom';"],
    ["wp-cli.yml", "path: other-core"],
    ["composer.json", '{"extra":{"wordpress-install-dir":"elsewhere"}}'],
    ["composer.json", '{"config":{"allow-plugins":false}}'],
    [".ddev/config.yaml", "hooks: nope"],
  ]) {
    const ctx = await context(t);
    const filename = path.join(ctx.rootDir, name);
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, content);
    await assert.rejects(preflight(ctx));
    assert.equal(await readFile(filename, "utf8"), content);
    assert.ok(!ctx.calls.some(({ args }) => args[0] === "require" || args[0] === "start"));
  }
});

test("project paths reject traversal, escaping symlinks, and dangling symlinks", async (t) => {
  const root = await temporaryProject(t);
  const outside = await temporaryProject(t);

  for (const value of ["/../outside", "/a/../../outside", "C:/outside", "a\\b", "/", "a\0b"])
    assert.throws(() => projectRelativePath(value));

  await symlink(outside, path.join(root, "escape"));
  await assert.rejects(assertProjectPath(root, "escape/file"), /symlink/);
  await symlink(path.join(outside, "missing"), path.join(root, "dangling"));
  await assert.rejects(assertProjectPath(root, "dangling"), /symlink/);
  await mkdir(path.join(root, "inside"));
  await symlink(path.join(root, "inside"), path.join(root, "alias"));
  assert.equal(await assertProjectPath(root, "alias/new-file"), path.join(root, "alias/new-file"));
});

test("filesystem preparation preserves files and supports disabled or root-level logs", async (t) => {
  const ctx = await context(t, { wordpress: { debug: false } });
  await preflight(ctx);
  await prepareFilesystem(ctx);
  await writeFile(path.join(ctx.rootDir, "ray.php"), "custom Ray settings");
  ctx.settings.ddev.spatieRay = true;
  await prepareFilesystem(ctx);
  assert.equal(await readFile(path.join(ctx.rootDir, "ray.php"), "utf8"), "custom Ray settings");
  assert.ok(!(await readdir(path.join(ctx.rootDir, "wp-content"))).includes("logs"));
  const rootLogs = await context(t, { wordpress: { debugLogPath: "/wp-errors.log" } });
  await preflight(rootLogs);
  await prepareFilesystem(rootLogs);
});

test("Composer merges existing settings and installs from the lock on reruns", async (t) => {
  const ctx = await context(t);

  const existing = {
    name: "user/project",
    require: { "roots/wordpress": "^6.0", "some/package": "^1" },
    extra: { custom: "keep" },
    config: { "allow-plugins": { "other/plugin": true } },
    scripts: { custom: "echo keep" },
  };

  await writeFile(path.join(ctx.rootDir, "composer.json"), JSON.stringify(existing));
  await preflight(ctx);
  await prepareComposer(ctx);
  const composer = JSON.parse(await readFile(path.join(ctx.rootDir, "composer.json"), "utf8"));

  assert.deepEqual(composer.require, existing.require);
  assert.deepEqual(composer.scripts, existing.scripts);
  assert.equal(composer.extra.custom, "keep");
  assert.equal(composer.extra["wordpress-install-dir"], "wordpress");
  assert.equal(composer.config["allow-plugins"]["other/plugin"], true);
  assert.ok(ctx.calls.some(({ command, args }) => command === "composer" && args[0] === "install"));
  assert.ok(!ctx.calls.some(({ args }) => args[0] === "require"));
});

test("templates escape PHP literals and serialize unusual core paths", () => {
  const coreDir = "core's $directory";
  assert.match(renderIndex(coreDir), /core\\'s \$directory/);
  assert.match(renderRay("/Users/Jacob's project"), /Jacob\\'s project/);
  assert.ok(renderWpCli(coreDir).includes(coreDir));
});

test("preflight requires DDEV 1.24 for PHP 8.4 and reads an existing configuration's PHP version", async (t) => {
  for (const [version, passes] of [
    ["ddev version v1.23.5", false],
    ["ddev version v1.24.0", true],
    ["ddev version v1.25.6", true],
    ["", false],
  ]) {
    const ctx = await context(t);
    const { runCommand } = commandRunner((command, args) =>
      args[0] === "--version"
        ? command === "ddev"
          ? { stdout: `${version}\n` }
          : {}
        : { stdout: args[0] === "list" ? '{"raw":[]}' : "" },
    );

    if (passes) await preflight({ ...ctx, runCommand });
    else await assert.rejects(preflight({ ...ctx, runCommand }), /DDEV 1\.24\.0 or later/);
  }

  const ctx = await context(t);

  assert.equal((await preflight(ctx)).ddevPhpVersion, undefined);
  await mkdir(path.join(ctx.rootDir, ".ddev"));
  await writeFile(path.join(ctx.rootDir, ".ddev/config.yaml"), 'name: test-site\nphp_version: "8.3"\n');
  assert.equal((await preflight(ctx)).ddevPhpVersion, "8.3");
});

test("JSON files formatted by the project's Prettier keep their layout", async (t) => {
  const ctx = await context(t);
  const filename = path.join(ctx.rootDir, "composer.json");

  const formatted = stringifyJson(
    {
      require: { "roots/wordpress": "^6.8" },
      extra: { "wordpress-install-dir": "wordpress" },
      config: { "allow-plugins": { "roots/wordpress-core-installer": true } },
    },
    { indent: "\t", eol: "\n", finalNewline: true },
  );

  // Prettier's WordPress config uses tabs; a rerun with unchanged content leaves the text alone.
  await writeFile(filename, formatted);
  await prepareComposer(ctx);
  assert.equal(await readFile(filename, "utf8"), formatted);
  // Changed content is written in the file's own indentation and line endings.
  await writeFile(
    filename,
    formatted
      .replaceAll("\n", "\r\n")
      .replace('"wordpress-install-dir": "wordpress"', '"wordpress-install-dir": "old"'),
  );
  ctx.settings.wordpress.coreDir = "wordpress";
  await prepareComposer(ctx);
  const rewritten = await readFile(filename, "utf8");

  assert.equal(rewritten, formatted.replaceAll("\n", "\r\n"));
  // A byte-order mark, which Configra keeps too, is read and kept.
  await writeFile(
    filename,
    `${byteOrderMark}${formatted.replace('"wordpress-install-dir": "wordpress"', '"wordpress-install-dir": "old"')}`,
  );
  await prepareComposer(ctx);
  assert.equal(await readFile(filename, "utf8"), `${byteOrderMark}${formatted}`);
  await writeFile(
    path.join(ctx.rootDir, configFilename),
    stringifyJson(
      savedSettings({ wordpress: { adminUsername: undefined, adminPassword: undefined, adminEmail: undefined } }),
      {
        indent: "\t",
        eol: "\n",
        finalNewline: true,
      },
    ),
  );
  const before = await readFile(path.join(ctx.rootDir, configFilename), "utf8");

  await saveConfig(ctx.rootDir, JSON.parse(before));
  assert.equal(await readFile(path.join(ctx.rootDir, configFilename), "utf8"), before);
  await saveConfig(ctx.rootDir, { ...JSON.parse(before), extra: { kept: true } });
  assert.match(await readFile(path.join(ctx.rootDir, configFilename), "utf8"), /^\{\n\t"ddev": \{\n\t\t"projectName"/);
  await writeFile(path.join(ctx.rootDir, configFilename), `${byteOrderMark}${before}`);
  await saveConfig(ctx.rootDir, { ...parseConfig(`${byteOrderMark}${before}`), extra: { kept: true } });
  assert.match(await readFile(path.join(ctx.rootDir, configFilename), "utf8"), /^\uFEFF\{\n\t"ddev"/);
});
