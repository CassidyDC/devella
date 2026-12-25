/**
 * Settings Tests
 * @file Verify conditional settings collection and normalization behavior.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { collectSettings } from "../../src/cli/wizard.js";
import { normalizeSettings } from "../../src/config/normalize.js";
import {
  createSettingsSchema,
  isFieldActive,
  resolveField,
  standaloneKinds,
  toolingScopeChoices,
} from "../../src/config/settings.js";
import { validateField } from "../../src/config/validation.js";
import { credentialAnswers, savedSettings, recordingReporter } from "../fixtures/project.js";

/**
 * List the tooling fields of a schema.
 *
 * @param {object} [environment] Git layout and Configra availability.
 * @returns {object[]} Tooling field definitions.
 */
const toolingFields = (environment) => Object.values(createSettingsSchema("/tmp/test-site", environment).tooling);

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
  assert.equal(result.theme.customNamespace, "MyTheme");
});

test("the namespace question shows a vendor name only as an example", () => {
  const schema = createSettingsSchema("/tmp/test-site");

  for (const [kind, example] of [
    ["theme", "CassidyDC\\MyTheme"],
    ["plugin", "CassidyDC\\MyPlugin"],
  ]) {
    const { hint, initial } = schema[kind].customNamespace;

    assert.ok(hint.includes(example), hint);
    assert.equal(initial({ [kind]: { customName: "Site Tools" } }), "SiteTools");
  }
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

test("the tooling questions are asked when Configra is found, and skipped with their settings when it isn't", async () => {
  const raw = { ...savedSettings(), git: {} };

  /**
   * Collect the settings and list the questions asked after the administrator's.
   *
   * @param {object} environment Git layout and Configra availability.
   * @param {object} [answers={}] Answers by question name, where the default isn't wanted.
   * @returns {Promise<{requested: string[], settings: object}>} The questions asked and the collected settings.
   */
  const collect = async (environment, answers = {}) => {
    const requested = [];

    const settings = await collectSettings("/tmp/test-site", raw, {
      environment,
      reporter: recordingReporter().reporter,
      prompt: async ({ name, message, initial }) => {
        if (!Object.hasOwn(credentialAnswers, name)) requested.push(message);

        return { [name]: credentialAnswers[name] ?? answers[message] ?? initial };
      },
    });

    return { requested, settings };
  };

  const questions = {
    git: "Initialize Git repositories?",
    tooling: "Set up development tooling with Configra?",
    hooks: "Activate Git hooks for linting and formatting?",
    commitMessages: "How should the commit-message hook check subjects?",
  };

  const found = { git: { root: null }, configra: true };
  const everything = await collect(found);

  // The scope question is skipped while Site is the only choice.
  assert.deepEqual(everything.requested, Object.values(questions));
  assert.deepEqual(everything.settings.git, { enabled: true });
  assert.deepEqual(everything.settings.tooling, { enabled: true, hooks: true, commitMessages: "Plain" });

  assert.deepEqual(normalizeSettings(everything.settings, "/tmp/test-site", found).tooling, {
    enabled: true,
    scope: "Site",
    hooks: true,
    commitMessages: "Plain",
  });

  // Hooks need a repository root, so declining Git skips both hook questions.
  const withoutGit = await collect(found, { [questions.git]: false });

  assert.deepEqual(withoutGit.requested, [questions.git, questions.tooling]);
  assert.deepEqual(withoutGit.settings.tooling, { enabled: true });

  const withoutHooks = await collect(found, { [questions.hooks]: false });

  assert.deepEqual(withoutHooks.requested, [questions.git, questions.tooling, questions.hooks]);

  const declined = await collect(found, { [questions.tooling]: false });

  assert.deepEqual(declined.requested, [questions.git, questions.tooling]);
  assert.deepEqual(normalizeSettings(declined.settings, "/tmp/test-site", found).tooling, { enabled: false });

  const notFound = { git: { root: null }, configra: false };
  const hidden = await collect(notFound);

  assert.deepEqual(hidden.requested, [questions.git]);
  assert.deepEqual(hidden.settings.tooling, {});

  // Saved tooling answers stay in the file and never reach the installer while Configra isn't found.
  const normalized = normalizeSettings(
    { ...raw, git: { enabled: true }, tooling: { enabled: true, hooks: true, commitMessages: "Plain" } },
    "/tmp/test-site",
    notFound,
  );

  assert.deepEqual(normalized.git, { enabled: true });
  assert.deepEqual(normalized.tooling, {});

  for (const field of toolingFields(notFound)) assert.equal(isFieldActive(field, normalized), false);
});

test("the new fields are validated like other known fields", () => {
  const { git, tooling } = createSettingsSchema("/tmp/test-site");
  assert.equal(validateField(git.enabled, true), true);
  assert.notEqual(validateField(git.enabled, "yes"), true);
  assert.equal(validateField(tooling.enabled, false), true);
  assert.equal(validateField(tooling.hooks, true), true);
  for (const mode of ["Plain", "Conventional", "Off"]) assert.equal(validateField(tooling.commitMessages, mode), true);
  assert.notEqual(validateField(tooling.commitMessages, "plain"), true);

  // The scope's choices depend on earlier answers, so they are resolved before a value is checked.
  const withPlugin = { theme: {}, plugin: { custom: true }, git: { enabled: true }, tooling: { enabled: true } };
  const scope = resolveField(tooling.scope, withPlugin);

  assert.equal(validateField(scope, "Site"), true);
  assert.equal(validateField(scope, "Standalone plugin"), true);
  assert.equal(validateField(scope, "Site with child-local tooling"), true);
  assert.match(
    validateField(scope, "Standalone theme"),
    /^Choose one of: Site, Site with child-local tooling, Standalone plugin\.$/,
  );
  assert.equal(resolveField(tooling.hooks, withPlugin), tooling.hooks);
});

test("the Git and hooks conditions follow the injected Git lookup", () => {
  const rootDir = "/tmp/test-site";

  /**
   * Read whether a field would be asked.
   *
   * @param {object} environment Git layout and Configra availability.
   * @param {string} section Schema section name.
   * @param {string} name Field name.
   * @param {object} settings Active settings to evaluate.
   * @returns {boolean} Whether the field would be asked.
   */
  const shown = (environment, section, name, settings) =>
    isFieldActive(createSettingsSchema(rootDir, environment)[section][name], settings);

  const noRepository = { git: { root: null }, configra: true };
  const repositoryRoot = { git: { root: rootDir }, configra: true };
  const largerRepository = { git: { root: "/tmp" }, configra: true };
  const child = { theme: { custom: true }, plugin: {} };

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

  // A site that can't be initialized still gets the Git question when a custom directory could be standalone.
  for (const environment of [repositoryRoot, largerRepository]) {
    const { enabled } = createSettingsSchema(rootDir, environment).git;

    assert.equal(shown(environment, "git", "enabled", child), true);
    assert.equal(shown({ ...environment, configra: false }, "git", "enabled", child), false);
    assert.equal(enabled.message, "Initialize a Git repository for a standalone theme or plugin?");
    assert.match(enabled.hint, /already in a Git repository/);
  }

  assert.equal(createSettingsSchema(rootDir, noRepository).git.enabled.message, "Initialize Git repositories?");

  // A standalone theme or plugin is a repository root, so its hooks can be activated wherever the site sits.
  const standalone = { ...child, git: { enabled: true }, tooling: { enabled: true, scope: "Standalone theme" } };

  assert.equal(shown(largerRepository, "tooling", "hooks", standalone), true);
  assert.equal(
    shown(largerRepository, "tooling", "hooks", { ...standalone, tooling: { enabled: true, scope: "Site" } }),
    false,
  );
});

test("the scope choices follow the custom directories the user creates and the Git answer", async () => {
  /**
   * List the scope choices for a combination of answers.
   *
   * @param {boolean} theme Whether a custom theme is created.
   * @param {boolean} plugin Whether a custom plugin is created.
   * @param {boolean} [git=true] The Git answer.
   * @returns {string[]} The choices.
   */
  const choices = (theme, plugin, git = true) =>
    toolingScopeChoices({ theme: { custom: theme }, plugin: { custom: plugin }, git: { enabled: git } });

  const childLocal = "Site with child-local tooling";

  // Site is the only choice for a site without a custom theme or plugin, so its question is skipped.
  assert.deepEqual(choices(false, false), ["Site"]);
  assert.deepEqual(choices(true, false), ["Site", childLocal, "Standalone theme"]);
  assert.deepEqual(choices(false, true), ["Site", childLocal, "Standalone plugin"]);
  assert.deepEqual(choices(true, true), [
    "Site",
    childLocal,
    "Standalone theme",
    "Standalone plugin",
    "Standalone theme and plugin",
  ]);
  // A standalone theme or plugin gets its own repository, which a no to Git rules out. Child-local tooling
  // stays inside the site's repository, or none.
  assert.deepEqual(choices(true, true, false), ["Site", childLocal]);
  assert.deepEqual(standaloneKinds(childLocal), []);
  assert.deepEqual(standaloneKinds("Standalone theme and plugin"), ["theme", "plugin"]);
  assert.deepEqual(standaloneKinds("Standalone plugin"), ["plugin"]);
  assert.deepEqual(standaloneKinds("Site"), []);
  assert.deepEqual(standaloneKinds(undefined), []);
  assert.deepEqual(standaloneKinds("constructor"), []);

  const environment = { git: { root: null }, configra: true };

  const plugin = {
    custom: true,
    useNamespace: false,
    customName: "My Plugin",
    customSlug: "my-plugin",
    customFunctionPrefix: "my_plugin_",
  };

  /**
   * Collect the settings for a project with a custom plugin and report the scope question.
   *
   * @param {object} tooling Saved tooling answers.
   * @param {string} [answer] The scope to pick when asked.
   * @returns {Promise<{asked: object[], settings: object}>} The scope questions asked and the collected settings.
   */
  const collect = async (tooling, answer) => {
    const asked = [];

    const settings = await collectSettings(
      "/tmp/test-site",
      savedSettings({ wordpress: { projectType: "Plugin" }, plugin, git: { enabled: true }, tooling }),
      {
        environment,
        reporter: recordingReporter().reporter,
        prompt: async (options) => {
          if (options.name === "scope") asked.push(options);

          return {
            [options.name]:
              credentialAnswers[options.name] ?? (options.name === "scope" ? answer : undefined) ?? options.initial,
          };
        },
      },
    );

    return { asked, settings };
  };

  const first = await collect({ enabled: true, hooks: true, commitMessages: "Plain" }, "Standalone plugin");

  assert.equal(first.asked.length, 1);
  assert.deepEqual(first.asked[0].choices, ["Site", "Site with child-local tooling", "Standalone plugin"]);
  assert.equal(first.asked[0].initial, "Site");
  assert.equal(first.settings.tooling.scope, "Standalone plugin");
  assert.equal(normalizeSettings(first.settings, "/tmp/test-site", environment).tooling.scope, "Standalone plugin");

  // A saved scope that no longer applies is asked again, and an answer outside the choices is refused.
  const stale = await collect({ enabled: true, scope: "Standalone theme", hooks: true, commitMessages: "Plain" });

  assert.equal(stale.asked.length, 1);
  assert.equal(stale.settings.tooling.scope, "Site");
  assert.equal(
    stale.asked[0].validate("Standalone theme"),
    "Choose one of: Site, Site with child-local tooling, Standalone plugin.",
  );

  assert.throws(
    () =>
      normalizeSettings(
        savedSettings({
          wordpress: { projectType: "Plugin" },
          plugin,
          git: { enabled: true },
          tooling: { enabled: true, scope: "Standalone theme" },
        }),
        "/tmp/test-site",
        environment,
      ),
    /tooling\.scope: Choose one of: Site, Site with child-local tooling, Standalone plugin\./,
  );

  // With Site as the only choice, a stale standalone answer is ignored and never reaches the installer.
  const onlySite = normalizeSettings(
    savedSettings({
      git: { enabled: true },
      tooling: { enabled: true, scope: "Standalone plugin", hooks: true, commitMessages: "Plain" },
    }),
    "/tmp/test-site",
    environment,
  );

  assert.equal(onlySite.tooling.scope, "Site");
});
