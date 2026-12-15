/**
 * Starter Tests
 * @file Verify starter files, their headers and naming styles, PHP version warnings, and activation of the custom theme and plugin.
 */

import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { normalizeSettings } from "../../src/config/normalize.js";
import { prepareStarters } from "../../src/install/starters.js";
import { setupWordPress } from "../../src/install/integrations/wordpress.js";
import { commandRunner, recordingReporter, savedSettings, temporaryProject } from "../fixtures/project.js";
import { wordpressSimulation } from "../fixtures/wordpress.js";

const customSettings = {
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
};

/**
 * Create a project with a Composer lock that pins WordPress, ready for the starter stage.
 *
 * @param {import("node:test").TestContext} t Active test context for cleanup registration.
 * @param {object} [overrides=customSettings] Values to override in the standard saved settings.
 * @returns {Promise<object>} Starter stage context with a recording reporter.
 */
async function context(t, overrides = customSettings) {
  const rootDir = await temporaryProject(t);
  const { events, reporter } = recordingReporter();

  await writeFile(
    path.join(rootDir, "composer.lock"),
    JSON.stringify({ packages: [], "packages-dev": [{ name: "roots/wordpress", version: "6.8.3" }] }),
  );

  return { rootDir, settings: normalizeSettings(savedSettings(overrides), rootDir), reporter, events, facts: {} };
}

/**
 * Read a file inside the project.
 *
 * @param {string} rootDir Project directory.
 * @param {string} relative Project-relative file path.
 * @returns {Promise<string>} File contents.
 */
const read = (rootDir, relative) => readFile(path.join(rootDir, relative), "utf8");

test("starters declare their requirements and use the namespace or function-prefix style", async (t) => {
  const ctx = await context(t);

  assert.deepEqual(await prepareStarters(ctx), { theme: true, plugin: true });
  assert.deepEqual((await readdir(path.join(ctx.rootDir, "wp-content/themes/my-theme"))).sort(), [
    "functions.php",
    "index.php",
    "style.css",
  ]);

  const style = await read(ctx.rootDir, "wp-content/themes/my-theme/style.css");
  const functions = await read(ctx.rootDir, "wp-content/themes/my-theme/functions.php");
  const plugin = await read(ctx.rootDir, "wp-content/plugins/my-plugin/my-plugin.php");

  for (const header of [style, plugin]) {
    assert.match(header, /Requires at least: 6\.8\n/);
    assert.match(header, /Requires PHP:\s+8\.4\n/);
  }

  assert.match(style, /Theme Name: My Theme\nText Domain: my-theme\n/);
  assert.match(functions, /^namespace CassidyDC\\MyTheme;$/m);
  assert.match(functions, /function enqueue_assets\(\) \{/);
  assert.ok(functions.includes("add_action( 'wp_enqueue_scripts', __NAMESPACE__ . '\\\\enqueue_assets' );"));
  assert.match(plugin, /Plugin Name:\s+My Plugin\n/);
  assert.match(plugin, /Text Domain:\s+my-plugin\n/);
  assert.doesNotMatch(plugin, /^namespace /m);
  assert.match(plugin, /function my_plugin_init\(\) \{/);
  assert.ok(plugin.includes("add_action( 'init', 'my_plugin_init' );"));
  assert.match(
    await read(ctx.rootDir, "wp-content/themes/my-theme/index.php"),
    /esc_html__\( 'Nothing found\.', 'my-theme' \)/,
  );
  assert.ok(!ctx.events.some(([type]) => type === "warn"));
});

test("a rerun and a populated directory keep their files and get no starters", async (t) => {
  const ctx = await context(t);
  const cloned = path.join(ctx.rootDir, "wp-content/plugins/my-plugin");

  await mkdir(cloned, { recursive: true });
  await writeFile(path.join(cloned, "README.md"), "cloned plugin");
  assert.deepEqual(await prepareStarters(ctx), { theme: true, plugin: false });
  assert.deepEqual(await readdir(cloned), ["README.md"]);
  assert.ok(
    ctx.events.some(
      ([, message]) => message === "wp-content/plugins/my-plugin already holds files, so no starter files were added.",
    ),
  );
  await writeFile(path.join(ctx.rootDir, "wp-content/themes/my-theme/style.css"), "edited");
  assert.deepEqual(await prepareStarters(ctx), { theme: false, plugin: false });
  assert.equal(await read(ctx.rootDir, "wp-content/themes/my-theme/style.css"), "edited");
});

test("an existing DDEV PHP below 8.4 warns that starters won't activate, naming Configra's saved target in the scopes that have one", async (t) => {
  for (const [ddevPhpVersion, scope, advice] of [
    ["8.3", null, false],
    [null, null, false],
    ["8.2", "Site", true],
    ["8.2", "Standalone theme and plugin", true],
    // Configra reads a nested child's header on every run, so there is no saved target to change.
    ["8.2", "Site with child-local tooling", false],
  ]) {
    const ctx = await context(t);

    ctx.facts = { ddevPhpVersion };

    if (scope) ctx.settings.tooling = { enabled: true, scope };

    await prepareStarters(ctx);
    const warning = ctx.events.find(([type]) => type === "warn")?.[1] ?? "";

    assert.match(warning, /Raise php_version in \.ddev\/config\.yaml, or lower the Requires PHP header/);
    assert.equal(warning.includes("php.targetVersion in .configra/config.json"), advice);
  }

  const current = await context(t);

  current.facts = { ddevPhpVersion: "8.4" };
  await prepareStarters(current);
  assert.ok(!current.events.some(([type]) => type === "warn"));
});

test("starter headers need the locked WordPress version", async (t) => {
  const ctx = await context(t);

  await writeFile(path.join(ctx.rootDir, "composer.lock"), JSON.stringify({ packages: [] }));
  await assert.rejects(prepareStarters(ctx), /roots\/wordpress/);
});

/**
 * Run the WordPress stage against a simulation with the given starters and DDEV PHP version.
 *
 * @param {object} simulation WP-CLI simulation.
 * @param {{theme: boolean, plugin: boolean}} starters Starters written in this run.
 * @param {string|null} phpVersion PHP version DDEV selects.
 * @returns {Promise<{calls: object[], events: Array<Array<*>>}>} Recorded WP-CLI calls and reporter events.
 */
async function runWordPress(simulation, starters, phpVersion = "8.4") {
  const { events, reporter } = recordingReporter();
  const { calls, runCommand } = commandRunner((command, args) => simulation.handle(args));
  const settings = normalizeSettings(savedSettings(customSettings), "/tmp/test-site");

  await setupWordPress({ rootDir: "/tmp/test-site", settings, runCommand, reporter, starters, ddev: { phpVersion } });

  return { calls, events };
}

/**
 * Find WP-CLI activation calls.
 *
 * @param {object[]} calls Recorded runner calls.
 * @returns {string[]} Activated `kind slug` pairs.
 */
const activations = (calls) =>
  calls
    .filter(({ args }) => args.includes("activate"))
    .map(({ args }) =>
      args
        .slice(args.indexOf("activate") - 1)
        .filter((arg) => arg !== "activate")
        .join(" "),
    );

test("starters are activated on a fresh install only, with the default theme kept as an inactive fallback", async () => {
  const fresh = wordpressSimulation();
  const { calls } = await runWordPress(fresh, { theme: true, plugin: true });

  assert.deepEqual(activations(calls), ["theme my-theme", "plugin my-plugin"]);
  assert.deepEqual(fresh.state.themes, [
    { name: "my-theme", status: "active" },
    { name: "twentytwentysix", status: "inactive" },
  ]);

  const rerun = await runWordPress(wordpressSimulation({ installed: true }), { theme: true, plugin: true });

  assert.ok(!activations(rerun.calls).some((entry) => entry.includes("my-")));
});

test("a fresh install activates a custom theme and plugin that already held files, such as a clone", async () => {
  const cloned = () => ({
    themes: [{ name: "my-theme", status: "inactive" }],
    plugins: [{ name: "my-plugin", status: "inactive" }],
  });

  const fresh = wordpressSimulation(cloned());
  const { calls, events } = await runWordPress(fresh, { theme: false, plugin: false });

  assert.deepEqual(activations(calls), ["theme my-theme", "plugin my-plugin"]);
  assert.deepEqual(fresh.state.themes, [
    { name: "my-theme", status: "active" },
    { name: "twentytwentysix", status: "inactive" },
  ]);
  assert.ok(!events.some(([type]) => type === "warn"));

  const rerun = await runWordPress(wordpressSimulation({ ...cloned(), installed: true }), {
    theme: false,
    plugin: false,
  });

  assert.ok(!activations(rerun.calls).some((entry) => entry.includes("my-")));
});

test("an unrecognized directory, a refused activation, or an old DDEV PHP leaves the default theme active", async () => {
  const unrecognized = wordpressSimulation();
  const first = await runWordPress(unrecognized, { theme: false, plugin: false });

  assert.deepEqual(activations(first.calls), []);
  assert.deepEqual(unrecognized.state.themes, [{ name: "twentytwentysix", status: "active" }]);
  assert.ok(
    first.events.some(
      ([type, message]) =>
        type === "dim" &&
        message === "WordPress doesn't recognize a theme in wp-content/themes/my-theme, so none was activated.",
    ),
  );

  // WordPress refuses what it can't run, such as a plugin that needs a newer PHP. The install continues.
  const refused = wordpressSimulation({
    themes: [{ name: "my-theme", status: "inactive" }],
    plugins: [{ name: "my-plugin", status: "inactive" }],
    refused: ["my-theme", "my-plugin"],
  });

  const third = await runWordPress(refused, { theme: false, plugin: false });
  const warnings = third.events.filter(([type]) => type === "warn").map(([, message]) => message);

  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /^Couldn't activate the theme my-theme\. Error: Current PHP version/);
  assert.match(warnings[1], /^Couldn't activate the plugin my-plugin\. Error: Current PHP version/);
  assert.deepEqual(refused.state.themes, [
    { name: "my-theme", status: "inactive" },
    { name: "twentytwentysix", status: "active" },
  ]);
  assert.equal(refused.state.plugins.find((plugin) => plugin.name === "my-plugin").status, "inactive");

  const oldPhp = wordpressSimulation();
  const second = await runWordPress(oldPhp, { theme: true, plugin: true }, "8.3");

  assert.deepEqual(activations(second.calls), []);
  assert.deepEqual(oldPhp.state.themes, [{ name: "twentytwentysix", status: "active" }]);
  assert.match(
    second.events.find(([type]) => type === "warn")[1],
    /Not activating the starter theme and plugin: DDEV runs PHP 8\.3/,
  );
});
