/**
 * Contract Test
 * @file Check, with a real Configra, that the tooling it generates passes on the files Devella creates.
 *
 * Each case builds the site `devella install` creates, without Docker, sets up its tooling with the Configra
 * installed beside the packed Devella, and then runs what a user would run first: `npm run lint`,
 * `npm run format:check`, and a first commit of every file through the activated hooks. The cases cover a site
 * without a custom theme or plugin, and both starters in both naming styles under every tooling scope: checked
 * by the site, as standalone projects with their own repositories, and with tooling of their own in the site's
 * nested layout.
 *
 * The test runs Configra for real, which installs npm and Composer packages, so it runs only in a VM guest,
 * through `npm run test:vm -- --configra <path>`. Pass case names to run only those, and `--keep` to leave the
 * sites in place for a look.
 */

import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { consumerDirectory, findConfigra, run, runConfigra } from "./lib/guest.js";
import { childrenOf, prepareSite, siteAnswers, siteSelections, standaloneSelections } from "./lib/site.js";

// Node's test runner matches files named test-*.js, so refuse to run as a unit test.
if (process.env.NODE_TEST_CONTEXT) {
  console.error("This script installs packages and isn't a unit test. Run it through the VM script.");
  process.exit(1);
}

/** The root files Devella writes that the site's Prettier check covers. */
const rootFiles = ["composer.json", "devella-config.json", "wp-cli.yml"];

/** Each case's scope and the naming style of its starters. */
const cases = [
  { name: "site-without-children", scope: "site", theme: null, plugin: null },
  { name: "site", scope: "site", theme: "namespace", plugin: "prefix" },
  { name: "site-styles-swapped", scope: "site", theme: "prefix", plugin: "namespace" },
  { name: "standalone", scope: "standalone", theme: "namespace", plugin: "prefix" },
  { name: "standalone-styles-swapped", scope: "standalone", theme: "prefix", plugin: "namespace" },
  { name: "nested", scope: "nested", theme: "namespace", plugin: "prefix" },
  { name: "nested-styles-swapped", scope: "nested", theme: "prefix", plugin: "namespace" },
];

/**
 * Set up one target with Configra and report what its document says went wrong.
 *
 * @param {string} cwd Target directory.
 * @param {object} selections Configra config document for the target.
 * @param {string} scratch Directory for the selections file.
 * @returns {Promise<string[]>} Problems found, empty when the run succeeded.
 */
async function initialize(cwd, selections, scratch) {
  const file = path.join(scratch, "selections.json");

  await writeFile(file, JSON.stringify(selections, null, 2));
  const { exitCode, stdout, document } = await runConfigra(
    ["init", "--cwd", cwd, "--config", file, "--install", "--install-hooks"],
    { cwd },
  );

  if (!document) return [`Configra printed no JSON document (exit ${exitCode}): ${stdout.slice(0, 2000)}`];

  const problems = [];

  for (const { severity, code, message, path: where } of document.diagnostics) {
    console.log(`  ${severity} ${code}${where ? ` (${where})` : ""}: ${message}`);
    if (severity === "error") problems.push(`${code}: ${message}`);
  }

  for (const conflict of document.conflicts) problems.push(`Conflict ${conflict.id}: ${conflict.message}`);

  for (const phase of document.phases ?? []) {
    if (phase.status === "failed") problems.push(`The ${phase.manager ?? phase.phase} phase failed: ${phase.message}`);
  }

  if (exitCode !== 0) problems.push(`Configra exited with ${exitCode} and status ${document.status}.`);

  return problems;
}

/**
 * Format the root files Devella writes with the project's own Prettier, as the tooling stage does.
 *
 * @param {string} rootDir Site root.
 * @returns {Promise<string[]>} Problems found.
 */
async function formatRootFiles(rootDir) {
  const directory = path.join(rootDir, "node_modules", "prettier");
  const manifest = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"));
  const bin = typeof manifest.bin === "string" ? manifest.bin : Object.values(manifest.bin)[0];
  const code = await run(process.execPath, [path.resolve(directory, bin), "--write", ...rootFiles], { cwd: rootDir });

  return code === 0 ? [] : [`Prettier couldn't format the root files (exit ${code}).`];
}

/**
 * Run the generated checks in a directory.
 *
 * @param {string} cwd Directory whose `package.json` holds the scripts.
 * @param {string} label How to name the directory in a problem.
 * @returns {Promise<string[]>} Problems found.
 */
async function check(cwd, label) {
  const problems = [];

  for (const script of ["lint", "format:check"]) {
    console.log(`  npm run ${script} in ${label}`);
    const code = await run("npm", ["run", "--silent", script], { cwd });

    if (code !== 0) problems.push(`npm run ${script} failed in ${label} (exit ${code}).`);
  }

  return problems;
}

/**
 * Commit every file in a repository, which runs the activated hooks.
 *
 * @param {string} cwd Repository root.
 * @param {string} label How to name the repository in a problem.
 * @returns {Promise<string[]>} Problems found.
 */
async function commit(cwd, label) {
  console.log(`  First commit in ${label}`);
  const staged = await run("git", ["add", "--all"], { cwd });
  const committed =
    staged === 0 ? await run("git", ["commit", "--quiet", "-m", "Add the generated tooling"], { cwd }) : 1;

  return committed === 0 ? [] : [`The first commit failed in ${label}.`];
}

/**
 * Build one case's site, set up its tooling, and run its checks.
 *
 * @param {(typeof cases)[number]} testCase Scope and naming styles.
 * @param {boolean} keep Whether to leave the site in place.
 * @returns {Promise<string[]>} Problems found, empty when the case passes.
 */
async function runCase(testCase, keep) {
  const rootDir = await realpath(await mkdtemp(path.join(tmpdir(), `devella-contract-${testCase.name}-`)));
  const scratch = await mkdtemp(path.join(tmpdir(), "devella-contract-selections-"));
  const problems = [];

  try {
    const { settings } = await prepareSite(rootDir, siteAnswers(testCase));
    const children = childrenOf(settings);

    if (testCase.scope === "standalone") {
      for (const child of children) {
        const cwd = path.join(rootDir, child.path);
        const label = child.path;

        if ((await run("git", ["init", "--quiet"], { cwd })) !== 0) problems.push(`git init failed in ${label}.`);

        problems.push(...(await initialize(cwd, standaloneSelections(child), scratch)));
        problems.push(...(await check(cwd, label)), ...(await commit(cwd, label)));
      }

      return problems;
    }

    problems.push(
      ...(await initialize(
        rootDir,
        siteSelections(children, testCase.scope === "nested" ? "nested" : undefined),
        scratch,
      )),
    );
    problems.push(...(await formatRootFiles(rootDir)), ...(await check(rootDir, "the site root")));

    if (testCase.scope === "nested") {
      for (const child of children) problems.push(...(await check(path.join(rootDir, child.path), child.path)));
    }

    problems.push(...(await commit(rootDir, "the site repository")));

    return problems;
  } catch (error) {
    return [...problems, error.stack ?? String(error)];
  } finally {
    await rm(scratch, { recursive: true, force: true });

    if (keep) console.log(`  Kept ${rootDir}`);
    else await rm(rootDir, { recursive: true, force: true });
  }
}

const requested = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const unknown = requested.filter((name) => !cases.some((testCase) => testCase.name === name));

if (unknown.length) {
  console.error(`Unknown case ${unknown.join(", ")}. Use ${cases.map((testCase) => testCase.name).join(", ")}.`);
  process.exit(1);
}

try {
  console.log(`Contract test with Configra ${findConfigra().manifest.version}, installed in ${consumerDirectory()}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const failures = [];

for (const testCase of cases.filter((entry) => !requested.length || requested.includes(entry.name))) {
  console.log(`\nCase ${testCase.name}`);
  const problems = await runCase(testCase, process.argv.includes("--keep"));

  for (const problem of problems) console.log(`  FAILED: ${problem}`);

  if (problems.length) failures.push(testCase.name);
  else console.log("  Passed");
}

if (failures.length) {
  console.error(`\nContract test failed: ${failures.join(", ")}.`);
  process.exit(1);
}

console.log("\nContract test passed.");
