/**
 * Prepared Site
 * @file Build the site `devella install` creates, without Docker, for the scripts that run in a VM guest.
 *
 * The site comes from Devella's own stages, loaded from the installed package: the saved configuration, the
 * project files, Composer with WordPress core, the starters, and the Git repository with its `.gitignore`. The
 * DDEV and WordPress stages need Docker, so a stub stands in for the `wp-config.php` that DDEV creates.
 */

import { access, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadDevella } from "./guest.js";

/** A reporter that shows only warnings and errors, so a guest's log holds the checks and not each stage's lines. */
export const quietReporter = Object.freeze({
  ...Object.fromEntries(
    ["info", "success", "dim", "heading", "clear", "header", "help", "debug"].map((name) => [name, () => {}]),
  ),
  warn: (message) => console.log(`  Warning: ${message}`),
  error: (message) => console.error(`  Error: ${message}`),
});

/**
 * Build a reporter that keeps the warnings and errors it shows, for a check of what a stage told the user.
 *
 * @returns {object} A reporter with the messages it received under `warnings` and `errors`.
 */
export function recordingReporter() {
  const warnings = [];
  const errors = [];

  return {
    ...quietReporter,
    warnings,
    errors,
    warn(message) {
      warnings.push(message);
      quietReporter.warn(message);
    },
    error(message) {
      errors.push(message);
      quietReporter.error(message);
    },
  };
}

/**
 * Build the wizard answers for one custom directory.
 *
 * @param {"theme"|"plugin"} kind Custom directory type.
 * @param {"namespace"|"prefix"|null} style Naming style of its starter, or null for no custom directory.
 * @returns {object} The answers for the directory's questions.
 */
function customAnswers(kind, style) {
  if (!style) return { custom: false };

  const name = `Check ${kind === "theme" ? "Theme" : "Plugin"}`;
  const naming =
    style === "namespace"
      ? { useNamespace: true, customNamespace: `CassidyDC\\Check${kind === "theme" ? "Theme" : "Plugin"}` }
      : { useNamespace: false, customFunctionPrefix: `check_${kind}_` };

  return { custom: true, customName: name, customSlug: `check-${kind}`, ...naming };
}

/**
 * Build the wizard answers for a site with the given custom directories.
 *
 * @param {{theme?: "namespace"|"prefix"|null, plugin?: "namespace"|"prefix"|null, tooling?: object}} [options={}] Naming style of each starter, and the tooling answers.
 * @returns {object} Answers in the shape `devella-config.json` saves, plus the administrator's.
 */
export function siteAnswers({ theme = null, plugin = null, tooling } = {}) {
  return {
    ddev: { projectName: "devella-prepared-site", localhost: false, spatieRay: false },
    wordpress: {
      adminUsername: "admin",
      adminPassword: "prepared-site",
      adminEmail: "admin@example.test",
      siteTitle: "Prepared Site",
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
    plugin: { ...customAnswers("plugin", plugin), ai1wm: false },
    theme: { ...customAnswers("theme", theme), defaultTheme: true },
    git: { enabled: true },
    ...(tooling ? { tooling } : {}),
    devConfig: { docs: true },
  };
}

/**
 * Run Devella's stages up to the Git stage in a directory, as `devella install` does before DDEV starts.
 * A second call on the same directory is a rerun: like the wizard, it keeps the record of applied tooling.
 *
 * With tooling answers, the settings are read as they are when Configra is found, and the context carries the
 * installed Configra, so the tooling stage can follow.
 *
 * @param {string} rootDir Existing directory for the site, empty before the first call.
 * @param {object} answers Wizard answers from `siteAnswers`.
 * @param {{reporter?: object}} [options={}] A reporter.
 * @returns {Promise<{rootDir: string, settings: object, context: object}>} Normalized settings and the install context after the Git stage.
 */
export async function prepareSite(rootDir, answers, { reporter = quietReporter } = {}) {
  const [{ normalizeSettings }, store, { runCommand }, files, composer, starters, git, { findConfigra }] =
    await Promise.all(
      [
        "src/config/normalize.js",
        "src/config/store.js",
        "src/system/process.js",
        "src/install/filesystem.js",
        "src/install/integrations/composer.js",
        "src/install/starters.js",
        "src/install/git.js",
        "src/install/integrations/configra.js",
      ].map(loadDevella),
    );

  const configra = answers.tooling ? findConfigra() : null;
  const environment = { git: { root: await git.findGitRoot(rootDir) }, configra: !!configra };
  const applied = await store.readAppliedTooling(rootDir);
  const saved = Object.keys(applied).length ? { ...answers, tooling: { ...answers.tooling, applied } } : answers;
  const settings = normalizeSettings(saved, rootDir, environment);
  const context = { rootDir, settings, runCommand, reporter, configra };

  await store.saveConfig(rootDir, saved);
  await files.prepareFilesystem(context);
  await composer.prepareComposer(context);
  context.starters = await starters.prepareStarters(context);
  context.git = await git.setupGit(context);

  const stub = path.join(rootDir, "wp-config.php");

  // WP-CLI creates the real file in the WordPress stage. Configra reads it only to recognize a site.
  if (
    !(await access(stub).then(
      () => true,
      () => false,
    ))
  ) {
    await writeFile(stub, "<?php\n// #ddev-generated: stands in for the file DDEV creates.\n");
  }

  return { rootDir, settings, context };
}

/**
 * List a site's custom directories with the values Devella passes to Configra for each.
 *
 * @param {object} settings Normalized settings.
 * @returns {{kind: "theme"|"plugin", path: string, prefix: string, textDomain: string}[]} Each child's path, prefix, and text domain.
 */
export function childrenOf(settings) {
  return ["theme", "plugin"]
    .filter((kind) => settings[kind].custom)
    .map((kind) => ({
      kind,
      path: `wp-content/${kind}s/${settings[kind].customSlug}`,
      prefix: settings[kind].customNamespace ?? settings[kind].customFunctionPrefix,
      textDomain: settings[kind].customSlug,
    }));
}

/**
 * Build the selections for a site whose root tooling checks its children, or gives each its own in the nested layout.
 *
 * @param {ReturnType<typeof childrenOf>} children The site's children.
 * @param {"nested"} [layout] Configra layout, or nothing for its default.
 * @returns {object} A Configra config document.
 */
export function siteSelections(children, layout) {
  const packages = Object.fromEntries(
    children.map(({ path: child, prefix, textDomain }) => [child, { prefix, textDomain }]),
  );

  return {
    version: 1,
    project: "wordpress-site",
    ...(layout ? { layout } : {}),
    ...(children.length ? { packages: children.map((child) => child.path) } : {}),
    commitMessages: "plain",
    ...(children.length ? { wordpress: { packages } } : {}),
  };
}

/**
 * Build the selections for a child that is a project of its own.
 *
 * @param {ReturnType<typeof childrenOf>[number]} child The standalone child.
 * @returns {object} A Configra config document.
 */
export function standaloneSelections({ kind, prefix, textDomain }) {
  return {
    version: 1,
    project: `wordpress-${kind}`,
    commitMessages: "plain",
    wordpress: { packages: { ".": { prefix, textDomain } } },
  };
}
