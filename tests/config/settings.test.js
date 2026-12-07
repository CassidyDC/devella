/**
 * Settings Tests
 * @file Verify conditional settings collection and normalization behavior.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { collectSettings } from "../../src/cli/wizard.js";
import { normalizeSettings } from "../../src/config/normalize.js";
import { createSettingsSchema, isFieldActive } from "../../src/config/settings.js";
import { validateField } from "../../src/config/validation.js";
import { credentialAnswers, savedSettings, recordingReporter } from "../fixtures/project.js";

/**
 * List the tooling fields of the default schema.
 *
 * @returns {object[]} Tooling field definitions.
 */
const toolingFields = () => Object.values(createSettingsSchema("/tmp/test-site").tooling);

test("disabled logging needs no path and inactive custom settings never execute", () => {
  const raw = savedSettings({
    wordpress: { debug: false, debugLogPath: undefined },
    theme: { custom: false, customSlug: "stale-theme" },
    plugin: { custom: true, customSlug: "stale-plugin" },
    devConfig: { git: true, toolsetWPContent: true },
  });

  const normalized = normalizeSettings(raw, "/tmp/test-site");

  assert.equal(normalized.wordpress.debugLog, false);
  assert.equal(normalized.wordpress.debugScript, false);
  assert.equal(normalized.wordpress.debugLogPath, null);
  assert.equal(normalized.wordpress.coreDir, "wordpress");
  assert.equal(normalized.plugin.custom, undefined);
  assert.equal(normalized.theme.customSlug, undefined);
  assert.equal(normalized.devConfig.git, undefined);
  assert.equal(raw.theme.customSlug, "stale-theme");
});

test("saved fields are revalidated; missing fields and passwords are collected", async () => {
  const raw = savedSettings({ ddev: { localhost: "false" }, wordpress: { adminEmail: 42 }, devConfig: { git: true } });
  const requested = [];
  const answers = {
    ...credentialAnswers,
    localhost: false,
    adminEmail: "fixed@example.test",
    adminPassword: "new-secret",
  };

  const settings = await collectSettings("/tmp/test-site", raw, {
    reporter: recordingReporter().reporter,
    prompt: async ({ name }) => {
      requested.push(name);
      return { [name]: answers[name] };
    },
  });

  assert.deepEqual(requested, ["localhost", "adminUsername", "adminPassword", "adminEmail"]);
  assert.equal(settings.devConfig.git, true);
  assert.equal(settings.wordpress.adminPassword, "new-secret");
  assert.equal(raw.wordpress.adminPassword, "test-password");
});

test("conditional prompts skip stale disabled values and resolve dependent defaults", async () => {
  const raw = savedSettings({ wordpress: { debug: false }, theme: { custom: true, customName: "My Theme" } });
  const requested = [];

  const result = await collectSettings("/tmp/test-site", raw, {
    reporter: recordingReporter().reporter,
    prompt: async ({ name, initial }) => {
      requested.push(name);
      return { [name]: credentialAnswers[name] ?? initial };
    },
  });

  assert.deepEqual(requested, [
    ...Object.keys(credentialAnswers),
    "useNamespace",
    "customSlug",
    "customNamespace",
  ]);
  assert.equal(result.theme.customSlug, "my-theme");
  assert.equal(result.theme.customNamespace, "CassidyDC\\MyTheme");
});

test("normalization rejects invalid saved values, choices, and paths", () => {
  for (const changes of [
    { wordpress: { coreDir: "/../outside" } },
    { wordpress: { wpEnvType: "Unknown" } },
    { ddev: { localhost: "true" } },
    { wordpress: { debugLogPath: "/../../outside.log" } },
  ]) {
    assert.throws(() => normalizeSettings(savedSettings(changes), "/tmp/test-site"));
  }
});

test("a stale answer to a question that no longer applies doesn't open its follow-up questions", async () => {
  const raw = savedSettings({
    wordpress: { projectType: "Plugin" },
    theme: { custom: true },
    plugin: { custom: false },
  });

  const requested = [];

  await collectSettings("/tmp/test-site", raw, {
    reporter: recordingReporter().reporter,
    prompt: async ({ name }) => {
      requested.push(name);
      return { [name]: credentialAnswers[name] };
    },
  });

  assert.deepEqual(requested, Object.keys(credentialAnswers));
});

test("the Git question is asked, and tooling questions stay hidden until the tooling stage acts on them", async () => {
  const environment = { git: { root: null }, configra: true };
  const raw = { ...savedSettings(), git: {} };
  const requested = [];

  const settings = await collectSettings("/tmp/test-site", raw, {
    environment,
    reporter: recordingReporter().reporter,
    prompt: async ({ name, initial }) => {
      requested.push(name);
      return { [name]: credentialAnswers[name] ?? initial };
    },
  });

  assert.deepEqual(requested, [...Object.keys(credentialAnswers), "enabled"]);
  assert.deepEqual(settings.git, { enabled: true });
  assert.deepEqual(settings.tooling, {});

  const normalized = normalizeSettings(
    { ...raw, git: { enabled: true }, tooling: { enabled: true, hooks: true } },
    "/tmp/test-site",
    environment,
  );

  assert.deepEqual(normalized.git, { enabled: true });
  assert.deepEqual(normalized.tooling, {});

  for (const field of toolingFields()) {
    assert.equal(isFieldActive(field, normalized), false);
  }
});

test("the new fields are validated like other known fields", () => {
  const { git, tooling } = createSettingsSchema("/tmp/test-site");
  assert.equal(validateField(git.enabled, true), true);
  assert.notEqual(validateField(git.enabled, "yes"), true);
  assert.equal(validateField(tooling.enabled, false), true);
  assert.equal(validateField(tooling.scope, "Site"), true);
  assert.notEqual(validateField(tooling.scope, "Standalone plugin"), true);
  assert.equal(validateField(tooling.hooks, true), true);
  for (const mode of ["Plain", "Conventional", "Off"]) assert.equal(validateField(tooling.commitMessages, mode), true);
  assert.notEqual(validateField(tooling.commitMessages, "plain"), true);
});

test("the Git and hooks conditions follow the injected Git lookup", () => {
  const rootDir = "/tmp/test-site";

  /**
   * Read a field's condition with its hidden flag removed, as its installer stage will.
   *
   * @param {object} environment Git layout and Configra availability.
   * @param {string} section Schema section name.
   * @param {string} name Field name.
   * @param {object} settings Active settings to evaluate.
   * @returns {boolean} Whether the field would be asked.
   */
  const shown = (environment, section, name, settings) =>
    isFieldActive({ ...createSettingsSchema(rootDir, environment)[section][name], hidden: false }, settings);

  const noRepository = { git: { root: null }, configra: true };
  const repositoryRoot = { git: { root: rootDir }, configra: true };
  const largerRepository = { git: { root: "/tmp" }, configra: true };

  assert.equal(shown(noRepository, "git", "enabled", {}), true);
  assert.equal(shown(repositoryRoot, "git", "enabled", {}), false);
  assert.equal(shown(largerRepository, "git", "enabled", {}), false);
  assert.equal(shown(noRepository, "tooling", "hooks", { git: { enabled: true }, tooling: { enabled: true } }), true);
  assert.equal(shown(noRepository, "tooling", "hooks", { git: { enabled: false }, tooling: { enabled: true } }), false);
  assert.equal(shown(repositoryRoot, "tooling", "hooks", { git: {}, tooling: { enabled: true } }), true);
  assert.equal(shown(largerRepository, "tooling", "hooks", { git: {}, tooling: { enabled: true } }), false);
  assert.equal(shown(repositoryRoot, "tooling", "hooks", { git: {}, tooling: { enabled: false } }), false);
  assert.equal(shown({ ...noRepository, configra: false }, "tooling", "enabled", {}), false);
  assert.equal(shown(noRepository, "tooling", "scope", { tooling: { enabled: true } }), false);
  assert.equal(shown(noRepository, "tooling", "commitMessages", { tooling: { enabled: true, hooks: true } }), true);
  assert.equal(shown(noRepository, "tooling", "commitMessages", { tooling: { enabled: true, hooks: false } }), false);
});
