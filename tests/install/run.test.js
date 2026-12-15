/**
 * Installer Tests
 * @file Verify complete installation, restart recovery, and failure handling.
 */

import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { runInstaller } from "../../src/install/run.js";
import { configFilename, readConfigText, saveConfig } from "../../src/config/store.js";
import { runCli } from "../../src/cli/run.js";
import { CancelledError } from "../../src/cli/wizard.js";
import { ToolingError } from "../../src/install/tooling.js";
import { configraRunner, fakeConfigra, isConfigraRun, readFixture } from "../fixtures/configra.js";
import { temporaryProject, savedSettings, commandRunner, recordingReporter } from "../fixtures/project.js";
import { wordpressSimulation } from "../fixtures/wordpress.js";

/**
 * Return a prompt stub that supplies saved answers and run confirmation.
 *
 * @param {object} settings Wizard settings to return for each prompt.
 * @param {{restart?: boolean, cancel?: boolean}} [options={}] Control config restart or final cancellation.
 * @returns {(options: object) => Promise<object>} Prompt adapter returning simulated answers.
 */
function promptFor(settings, { restart = false, cancel = false } = {}) {
  return async ({ name, initial }) => {
    if (name === "dockerProvider") return { dockerProvider: cancel ? "exit" : "" };
    if (name === "reuse") return { reuse: restart ? "Start from scratch" : "Continue with existing config" };
    if (name === "answer") return { answer: cancel ? "exit" : "run" };
    if (name === "adminPassword") return { adminPassword: settings.wordpress.adminPassword };
    const value = Object.values(settings).find((section) => Object.hasOwn(section, name))?.[name];
    return { [name]: value ?? initial };
  };
}

test("the full installer supports a fresh project, a rerun, and recovery from a partial homepage setup", async (t) => {
  const rootDir = await temporaryProject(t);
  const settings = savedSettings({ wordpress: { debug: false }, devConfig: { git: true, toolsetWPContent: true } });

  await saveConfig(rootDir, settings);
  const simulation = wordpressSimulation();

  const { calls, runCommand } = commandRunner(async (command, args) => {
    if (args[0] === "--version" || args[0] === "info" || command === "composer") return {};

    assert.equal(command, "ddev");

    if (args[0] === "list") return { stdout: '{"raw":[]}' };

    if (args[0] === "stop") return { exitCode: 1, stderr: "project not found" };

    if (args[0] === "config") {
      await mkdir(path.join(rootDir, ".ddev"), { recursive: true });
      await writeFile(path.join(rootDir, ".ddev/config.yaml"), "name: test-site\ntype: wordpress\n");
      return {};
    }

    if (args[0] === "start") return {};

    return simulation.handle(args);
  });

  const context = { rootDir, prompt: promptFor(settings), reporter: recordingReporter().reporter, runCommand };

  assert.deepEqual(await runInstaller(context), { freshInstall: true });
  const firstDdevConfig = await readFile(path.join(rootDir, ".ddev/config.yaml"), "utf8");
  const saved = JSON.parse(await readConfigText(rootDir));

  assert.equal(saved.wordpress.adminPassword, undefined);
  assert.equal(saved.devConfig.git, true);
  assert.equal(saved.devConfig.toolsetWPContent, true);
  assert.ok(!(await readdir(rootDir)).includes(".git"));
  assert.ok(!(await readdir(path.join(rootDir, "wp-content"))).includes("logs"));
  assert.ok(calls.every(({ options }) => options.cwd === rootDir));
  const dockerCheck = calls.findIndex(({ command, args }) => command === "docker" && args[0] === "info");
  const composerInstall = calls.findIndex(({ command, args }) => command === "composer" && args[0] !== "--version");
  const ddevStart = calls.findIndex(({ command, args }) => command === "ddev" && args[0] === "start");
  const wpInstall = calls.findIndex(({ args }) => args[0] === "wp" && args[1] === "core" && args[2] === "install");

  assert.ok(dockerCheck >= 0 && dockerCheck < composerInstall && composerInstall < ddevStart && ddevStart < wpInstall);
  calls.length = 0;
  simulation.state.options.show_on_front = "posts";
  simulation.state.options.page_on_front = "0";
  assert.deepEqual(await runInstaller(context), { freshInstall: false });
  assert.equal(simulation.state.options.page_on_front, "10");
  assert.equal(await readFile(path.join(rootDir, ".ddev/config.yaml"), "utf8"), firstDdevConfig);
  assert.ok(!calls.some(({ args }) => args[0] === "config" || args[0] === "stop"));
  assert.ok(!calls.some(({ args }) => args[1] === "core" && args[2] === "install"));
  assert.ok(!calls.some(({ args }) => args[1] === "post" && ["delete", "create"].includes(args[2])));
});

test("confirmation exit and Ctrl+C create no files or subprocesses", async (t) => {
  const settings = savedSettings();

  for (const interrupt of [false, true]) {
    const rootDir = await temporaryProject(t);
    const { calls, runCommand } = commandRunner();

    const prompt = interrupt
      ? async () => {
          throw new CancelledError(130);
        }
      : promptFor(settings, { cancel: true });

    await assert.rejects(
      runInstaller({ rootDir, prompt, reporter: recordingReporter().reporter, runCommand }),
      CancelledError,
    );

    assert.deepEqual(await readdir(rootDir), []);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, "docker");
    assert.deepEqual(calls[0].args, ["info"]);
  }
});

test("a preflight failure saves answers without the password and stops the full installer", async (t) => {
  const rootDir = await temporaryProject(t);
  const settings = savedSettings();

  await writeFile(path.join(rootDir, configFilename), "broken JSON");
  let dockerInfoChecks = 0;

  const { calls, runCommand } = commandRunner((command, args) => {
    if (command === "docker" && args[0] === "info" && [1, 3].includes(++dockerInfoChecks))
      throw new Error("Docker provider stopped after the startup check");
  });

  await assert.rejects(
    runInstaller({
      rootDir,
      prompt: promptFor(settings, { restart: true }),
      reporter: recordingReporter().reporter,
      runCommand,
    }),
    /Docker is unavailable/,
  );

  const saved = JSON.parse(await readConfigText(rootDir));

  assert.equal(saved.wordpress.siteTitle, settings.wordpress.siteTitle);
  for (const key of ["adminUsername", "adminPassword", "adminEmail"]) assert.equal(saved.wordpress[key], undefined);
  assert.equal(await readFile(path.join(rootDir, "devella-config_000.bak"), "utf8"), "broken JSON");
  assert.deepEqual((await readdir(rootDir)).sort(), [configFilename, "devella-config_000.bak"]);
  assert.equal(calls.at(-1).command, "docker");
  assert.deepEqual(calls.at(-1).args, ["info"]);
});

test("a Composer failure prevents DDEV and WordPress execution", async (t) => {
  const rootDir = await temporaryProject(t);
  const settings = savedSettings();

  await saveConfig(rootDir, settings);

  const { calls, runCommand } = commandRunner((command, args) => {
    if (command === "composer" && args[0] !== "--version") throw new Error("Composer dependency resolution failed");
    if (command === "ddev" && args[0] === "list") return { stdout: '{"raw":[]}' };
  });

  await assert.rejects(
    runInstaller({ rootDir, prompt: promptFor(settings), reporter: recordingReporter().reporter, runCommand }),
    /dependency resolution failed/,
  );

  assert.ok(!calls.some(({ command, args }) => command === "ddev" && !["--version", "list"].includes(args[0])));
});

const pkg = { name: "devella", version: "0.0.0", description: "" };

/**
 * Prepare a project whose install reaches the tooling stage, with a simulated DDEV, WordPress, and Configra.
 *
 * @param {import("node:test").TestContext} t Active test context for cleanup registration.
 * @param {Array<string|object|Function>} responses One response for each expected Configra run.
 * @param {{configra?: object|null, tooling?: object}} [options={}] The Configra the resolver finds, and tooling answers.
 * @returns {Promise<object>} The installer's options, with the recorded calls, Configra runs, and reporter events.
 */
async function toolingInstall(t, responses, { configra = fakeConfigra, tooling = {} } = {}) {
  const rootDir = await temporaryProject(t);

  const settings = savedSettings({
    git: { enabled: true },
    tooling: { enabled: true, hooks: true, commitMessages: "Plain", ...tooling },
  });

  await saveConfig(rootDir, settings);
  const simulation = wordpressSimulation();
  const { events, reporter } = recordingReporter();

  const { calls, runs, runCommand } = configraRunner(responses, async (command, args, { cwd }) => {
    if (args[0] === "--version" || args[0] === "info" || command === "composer") return {};

    if (command === "git") {
      if (args[0] === "init") await mkdir(path.join(cwd, ".git"));

      return {};
    }

    assert.equal(command, "ddev");

    if (args[0] === "list") return { stdout: '{"raw":[]}' };

    if (args[0] === "stop") return { exitCode: 1, stderr: "project not found" };

    if (args[0] === "config") {
      await mkdir(path.join(rootDir, ".ddev"), { recursive: true });
      await writeFile(path.join(rootDir, ".ddev/config.yaml"), "name: test-site\ntype: wordpress\n");

      return {};
    }

    return args[0] === "start" ? {} : simulation.handle(args);
  });

  return {
    rootDir,
    calls,
    runs,
    events,
    options: { rootDir, prompt: promptFor(settings), reporter, runCommand, findConfigra: () => configra, pkg },
  };
}

/**
 * Find the position of the first recorded call that matches.
 *
 * @param {object[]} calls Recorded calls.
 * @param {(call: object) => boolean} matches The test for a call.
 * @returns {number} The call's index, or -1.
 */
const callIndex = (calls, matches) => calls.findIndex(matches);

/** Whether a call opens the WordPress admin dashboard. */
const opensDashboard = ({ command, args }) => command === "ddev" && args[0] === "launch";

test("tooling follows WordPress, and the dashboard opens last", async (t) => {
  const { rootDir, calls, runs, events, options } = await toolingInstall(t, [
    "version",
    "init-site-without-children",
    "version",
    "update-unchanged",
  ]);

  assert.deepEqual(await runInstaller(options), { freshInstall: true });
  const versionCheck = callIndex(calls, ({ command, args }) => isConfigraRun(command, args) && args[1] === "--version");
  const firstWrite = callIndex(calls, ({ command, args }) => command === "git" && args[0] === "init");
  const wordpress = callIndex(calls, ({ args }) => args[0] === "wp" && args[1] === "core" && args[2] === "install");
  const tooling = callIndex(calls, ({ command, args }) => isConfigraRun(command, args) && args[1] === "init");

  assert.ok(versionCheck >= 0 && versionCheck < firstWrite && firstWrite < wordpress && wordpress < tooling);
  assert.ok(opensDashboard(calls.at(-1)));
  assert.deepEqual(calls.at(-1).args, ["launch", "wp-admin/"]);
  assert.equal(calls.filter(opensDashboard).length, 1);
  assert.deepEqual(runs[1].args.slice(0, 3), ["init", "--cwd", rootDir]);
  assert.ok(runs[1].args.includes("--install-hooks"));
  const messages = events.map(([, message]) => message);
  const finished = messages.indexOf("The devella installation process is all finished!");

  assert.ok(messages.indexOf("WordPress setup complete.") < messages.indexOf("Setting Up Development Tooling"));
  assert.ok(messages.indexOf("Development tooling is set up for the site, with its Git hooks active.") < finished);
  assert.ok(finished < messages.indexOf("Opening the WordPress admin dashboard..."));
  assert.deepEqual(JSON.parse(await readConfigText(rootDir)).tooling.applied, {
    ".": { scope: "Site", commitMessages: "plain", children: {} },
  });

  // A rerun finds the selections Configra saved, so it is an update, and the dashboard opens again.
  await mkdir(path.join(rootDir, ".configra"));
  await writeFile(
    path.join(rootDir, ".configra/config.json"),
    JSON.stringify(readFixture("init-site-without-children").selections),
  );
  calls.length = 0;
  assert.deepEqual(await runInstaller(options), { freshInstall: false });
  assert.deepEqual(runs[3].args, ["update", "--cwd", rootDir, "--json", "--install", "--install-hooks"]);
  assert.ok(opensDashboard(calls.at(-1)));
});

test("a tooling failure after WordPress succeeded is reported with the site's address, and exits with 1", async (t) => {
  const { calls, events, options } = await toolingInstall(t, ["version", "install-failed-npm"]);
  const status = await runCli(["install", "--no-clear", "--no-header"], options);

  assert.equal(status, 1);
  assert.ok(!calls.some(opensDashboard));
  const messages = events.map(([, message]) => message);

  assert.ok(messages.includes("WordPress setup complete."));
  assert.ok(!messages.includes("The devella installation process is all finished!"));
  const errors = events.filter(([name]) => name === "error").map(([, message]) => message);
  const failure = errors.filter((message) => /the npm install failed\./.test(message));

  // The installer prints the failure where it happens, and the CLI doesn't print it a second time.
  assert.equal(failure.length, 1);
  assert.match(failure[0], /Rerun `devella install` to try again\./);
  const where = messages.indexOf(
    "The WordPress site is ready at https://test-site.ddev.site. Open it with `ddev launch`.",
  );

  assert.ok(where > messages.indexOf(failure[0]));

  await assert.rejects(
    runInstaller((await toolingInstall(t, ["version", "install-failed-npm"])).options),
    (error) => error instanceof ToolingError && error.kind === "dependencies" && error.reported === true,
  );
});

test("an interruption during tooling exits with 130, and an unexpected error isn't reported as a tooling failure", async (t) => {
  const interrupted = await toolingInstall(t, ["version", { stdout: "", stderr: "", exitCode: 130 }]);

  assert.equal(await runCli(["install", "--no-clear", "--no-header"], interrupted.options), 130);
  assert.ok(!interrupted.calls.some(opensDashboard));
  assert.ok(!interrupted.events.some(([name]) => name === "error"));
  assert.ok(interrupted.events.some(([, message]) => message === "WordPress setup complete."));

  const broken = await toolingInstall(t, [
    "version",
    () => {
      throw new Error("The runner broke.");
    },
  ]);

  assert.equal(await runCli(["install", "--no-clear", "--no-header"], broken.options), 1);
  assert.deepEqual(
    broken.events.filter(([name]) => name === "error").map(([, message]) => message),
    ["The runner broke."],
  );
  assert.ok(!broken.events.some(([, message]) => /The WordPress site is ready/.test(message ?? "")));
});

test("tooling that Devella leaves alone still finishes the install, and without Configra the stage is skipped", async (t) => {
  const newer = await toolingInstall(t, ["version", "state-newer"]);

  assert.equal(await runCli(["install", "--no-clear", "--no-header"], newer.options), 0);
  assert.ok(opensDashboard(newer.calls.at(-1)));
  assert.ok(newer.events.some(([, message]) => message === "The devella installation process is all finished!"));
  assert.equal(JSON.parse(await readConfigText(newer.rootDir)).tooling.applied, undefined);

  const notFound = await toolingInstall(t, [], { configra: null });

  assert.equal(await runCli(["install", "--no-clear", "--no-header"], notFound.options), 0);
  assert.equal(notFound.runs.length, 0);
  assert.ok(!notFound.calls.some(({ command }) => command === "npm"));
  assert.ok(opensDashboard(notFound.calls.at(-1)));
  assert.ok(!notFound.events.some(([, message]) => message === "Setting Up Development Tooling"));
  // The saved tooling answers stay in the file for a run that finds Configra.
  assert.equal(JSON.parse(await readConfigText(notFound.rootDir)).tooling.enabled, true);

  const declined = await toolingInstall(t, [], { tooling: { enabled: false } });

  assert.equal(await runCli(["install", "--no-clear", "--no-header"], declined.options), 0);
  assert.equal(declined.runs.length, 0);
  assert.ok(opensDashboard(declined.calls.at(-1)));
});
