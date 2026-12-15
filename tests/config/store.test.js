/**
 * Configuration Store Tests
 * @file Verify saved settings, backups, and malformed configuration handling.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  configFilename,
  parseConfig,
  readAppliedTooling,
  readConfigText,
  saveAppliedTooling,
  saveConfig,
} from "../../src/config/store.js";
import { collectSettings, runWizard } from "../../src/cli/wizard.js";
import { stringifyJson } from "../../src/system/json.js";
import { credentialAnswers, recordingReporter, temporaryProject, savedSettings } from "../fixtures/project.js";

test("saved JSON retains unknown and deferred keys without administrator passwords", async (t) => {
  const root = await temporaryProject(t);
  const settings = { ...savedSettings({ devConfig: { git: true } }), futureSection: { enabled: true } };
  await saveConfig(root, settings);
  const saved = parseConfig(await readConfigText(root));
  assert.equal(saved.wordpress.adminPassword, undefined);
  assert.equal(settings.wordpress.adminPassword, "test-password");
  assert.equal(saved.devConfig.git, true);
  assert.deepEqual(saved.futureSection, { enabled: true });
  await saveConfig(root, settings);
  assert.deepEqual(await readdir(root), [configFilename]);
});

test("restart preserves the old config with monotonically numbered backups", async (t) => {
  const root = await temporaryProject(t);
  await writeFile(path.join(root, configFilename), "broken JSON");
  await writeFile(path.join(root, "devella-config_009.bak"), "old backup");
  await saveConfig(root, savedSettings(), { restart: true });
  assert.equal(await readFile(path.join(root, "devella-config_010.bak"), "utf8"), "broken JSON");
  assert.equal(parseConfig(await readConfigText(root)).ddev.projectName, "test-site");
});

test("malformed saved configs fail clearly and are not silently replaced", async (t) => {
  for (const text of ["{", "null", "[]", '{"wordpress": null}', '{"ddev": []}']) assert.throws(() => parseConfig(text));
  const root = await temporaryProject(t);
  await writeFile(path.join(root, configFilename), "bad");
  await assert.rejects(saveConfig(root, savedSettings()), /invalid JSON/);
  assert.equal(await readConfigText(root), "bad");
});

test("Git and tooling sections, including the applied record, round-trip through the wizard and the store", async (t) => {
  const root = await temporaryProject(t);

  const settings = savedSettings({
    git: { enabled: true },
    tooling: {
      enabled: true,
      scope: "Site",
      hooks: true,
      commitMessages: "Conventional",
      applied: {
        ".": {
          scope: "Site",
          commitMessages: "conventional",
          children: { "wp-content/themes/my-theme": { prefix: "CassidyDC\\MyTheme", textDomain: "my-theme" } },
        },
      },
    },
  });

  await saveConfig(root, settings);
  const saved = parseConfig(await readConfigText(root));

  assert.deepEqual(saved.git, settings.git);
  assert.deepEqual(saved.tooling, settings.tooling);

  const collected = await collectSettings(root, saved, {
    reporter: recordingReporter().reporter,
    prompt: async ({ name }) => ({ [name]: credentialAnswers[name] }),
  });

  assert.deepEqual(collected.tooling, settings.tooling);
  await saveConfig(root, collected);
  assert.deepEqual(parseConfig(await readConfigText(root)), saved);
});

test("the applied record is saved for each target without a backup, in the file's layout, and only when it changed", async (t) => {
  const root = await temporaryProject(t);
  const site = { scope: "Site", commitMessages: "plain", children: {} };
  const plugin = { scope: "Standalone plugin", children: { ".": { prefix: "my_plugin_", textDomain: "my-plugin" } } };

  assert.deepEqual(await readAppliedTooling(root), {});
  // The project's Prettier formats the file with tabs, and the record's write keeps them.
  await writeFile(
    path.join(root, configFilename),
    stringifyJson(savedSettings({ tooling: { enabled: true } }), { indent: "\t", eol: "\n", finalNewline: true }),
  );
  assert.deepEqual(await readAppliedTooling(root), {});
  await saveAppliedTooling(root, ".", site);
  await saveAppliedTooling(root, "wp-content/plugins/my-plugin", plugin);
  assert.deepEqual(await readAppliedTooling(root), { ".": site, "wp-content/plugins/my-plugin": plugin });
  const text = await readConfigText(root);

  assert.match(text, /^\{\n\t"ddev": \{\n\t\t"projectName"/);
  assert.equal(parseConfig(text).tooling.enabled, true);
  assert.deepEqual(await readdir(root), [configFilename]);

  // An unchanged record isn't written again, whatever the order of its keys.
  await writeFile(path.join(root, configFilename), text.replace("{\n", "{\n\n"));
  await saveAppliedTooling(root, ".", { children: {}, commitMessages: "plain", scope: "Site" });
  assert.equal(await readConfigText(root), text.replace("{\n", "{\n\n"));

  await saveAppliedTooling(root, ".", { ...site, commitMessages: "conventional" });
  assert.equal((await readAppliedTooling(root))["."].commitMessages, "conventional");
  assert.deepEqual((await readAppliedTooling(root))["wp-content/plugins/my-plugin"], plugin);
  assert.deepEqual(await readdir(root), [configFilename]);
});

test("the applied record survives starting from scratch, and the wizard never asks about it", async (t) => {
  const root = await temporaryProject(t);
  const applied = { ".": { scope: "Site", children: {} } };
  const requested = [];

  await saveConfig(root, savedSettings({ wordpress: { siteTitle: "Old Title" }, tooling: { enabled: true, applied } }));

  const result = await runWizard({
    rootDir: root,
    reporter: recordingReporter().reporter,
    environment: { git: { root: null }, configra: true },
    prompt: async ({ name, initial }) => {
      requested.push(name);

      if (name === "reuse") return { reuse: "Start from scratch" };

      if (name === "answer") return { answer: "run" };

      return { [name]: credentialAnswers[name] ?? initial };
    },
  });

  assert.equal(result.restart, true);
  assert.notEqual(result.settings.wordpress.siteTitle, "Old Title");
  assert.deepEqual(result.settings.tooling.applied, applied);
  assert.ok(!requested.includes("applied"));
  await saveConfig(root, result.settings, { restart: true });
  assert.deepEqual(await readAppliedTooling(root), applied);
  assert.ok((await readdir(root)).includes("devella-config_000.bak"));

  // A file that can't be read has no record to keep.
  await writeFile(path.join(root, configFilename), "broken JSON");

  const fresh = await runWizard({
    rootDir: root,
    reporter: recordingReporter().reporter,
    environment: { git: { root: null }, configra: true },
    prompt: async ({ name, initial }) =>
      name === "reuse"
        ? { reuse: "Start from scratch" }
        : name === "answer"
          ? { answer: "run" }
          : { [name]: credentialAnswers[name] ?? initial },
  });

  assert.equal(fresh.settings.tooling.applied, undefined);
});

test("the new sections and the applied record must be objects", () => {
  for (const text of [
    '{"git": true}',
    '{"tooling": []}',
    '{"tooling": {"applied": []}}',
    '{"tooling": {"applied": {".": 1}}}',
  ])
    assert.throws(() => parseConfig(text));
});

test("the administrator's username and email are dropped on save, including from an older file", async (t) => {
  const root = await temporaryProject(t);

  await writeFile(path.join(root, configFilename), JSON.stringify(savedSettings(), null, 2));
  assert.equal(parseConfig(await readConfigText(root)).wordpress.adminEmail, "admin@example.test");
  await saveConfig(root, savedSettings());
  const saved = parseConfig(await readConfigText(root));

  for (const key of ["adminUsername", "adminPassword", "adminEmail"]) assert.equal(saved.wordpress[key], undefined);
  assert.equal(saved.wordpress.siteTitle, "Test Site");
});
