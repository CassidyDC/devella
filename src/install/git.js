/**
 * Git Setup
 * @file Find Git repository roots, initialize the site repository, and maintain Devella's `.gitignore` entries.
 */

import path from "node:path";
import { lstat, writeFile } from "node:fs/promises";
import { assertProjectPath } from "../system/paths.js";
import { readOptionalFile } from "./filesystem.js";

/** First line of the `.gitignore` block that Devella maintains. */
export const gitignoreStart = "# Devella: site entries";

/** Last line of the `.gitignore` block that Devella maintains. */
export const gitignoreEnd = "# End of Devella's site entries";

/**
 * Find the nearest Git root by looking for a `.git` entry in the directory and then in each parent.
 * This is the test Configra uses, and it needs no `git` binary, so the wizard can run it before preflight.
 *
 * @param {string} directory Directory to start from.
 * @returns {Promise<string|null>} Absolute path of the nearest directory holding `.git`, or null.
 */
export async function findGitRoot(directory) {
  let current = path.resolve(directory);

  while (true) {
    try {
      await lstat(path.join(current, ".git"));
      return current;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    }

    const parent = path.dirname(current);

    if (parent === current) return null;

    current = parent;
  }
}

/**
 * List the custom themes and plugins that the site repository tracks.
 * Every child is a site child until standalone scopes ship with Configra's plugin and theme presets.
 *
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @returns {{kind: "theme"|"plugin", path: string}[]} Site children with their project-relative directories.
 */
export function siteChildren(settings) {
  return ["theme", "plugin"]
    .filter((kind) => settings[kind].custom)
    .map((kind) => ({ kind, path: `wp-content/${kind}s/${settings[kind].customSlug}` }));
}

/**
 * Build the site-level `.gitignore` entries Devella owns.
 * Third-party themes and plugins are ignored, except the site children, which the site repository tracks.
 * Files that hold machine-specific values, such as Ray's `ray.php`, are ignored too.
 *
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @returns {string[]} Ignore rules, in the order they must appear.
 */
export function gitignoreEntries(settings) {
  const { wordpress } = settings;
  const children = siteChildren(settings);
  const entries = [`/${wordpress.coreDir}/`, "/vendor/", "/wp-content/uploads/"];

  if (wordpress.debugLog) {
    const directory = path.posix.dirname(wordpress.debugLogPath);

    entries.push(directory === "." ? `/${wordpress.debugLogPath}` : `/${directory}/`);
  }

  if (settings.plugin.ai1wm) entries.push("/wp-content/ai1wm-backups/");

  for (const kind of ["theme", "plugin"]) {
    entries.push(`/wp-content/${kind}s/*`);
    for (const child of children.filter((entry) => entry.kind === kind)) entries.push(`!/${child.path}/`);
  }

  entries.push("/wp-config-ddev.php");

  // Ray's connection file holds this machine's absolute project path.
  if (settings.ddev.spatieRay) entries.push("/ray.php");

  entries.push("/devella-config_*.bak");

  return entries;
}

/**
 * Merge Devella's entries into `.gitignore` text without removing or reordering the user's lines.
 * Devella's lines live in a marked block that it rewrites; a line the user already has elsewhere is left out
 * of the block, except negations, which only work after the rule they reopen.
 *
 * @param {string|null} text Existing `.gitignore` contents, or null for a new file.
 * @param {string[]} entries Devella's ignore rules.
 * @returns {string} Updated contents.
 */
export function updateGitignore(text, entries) {
  const eol = text?.includes("\r\n") ? "\r\n" : "\n";
  const lines = text ? text.replace(/\r?\n$/, "").split(/\r?\n/) : [];
  const start = lines.indexOf(gitignoreStart);
  const end = start === -1 ? -1 : lines.indexOf(gitignoreEnd, start);
  const hasBlock = start !== -1 && end !== -1;
  const before = hasBlock ? lines.slice(0, start) : lines;
  const after = hasBlock ? lines.slice(end + 1) : [];
  const userLines = new Set([...before, ...after].map((line) => line.trim()));

  const block = [
    gitignoreStart,
    ...entries.filter((entry) => entry.startsWith("!") || !userLines.has(entry)),
    gitignoreEnd,
  ];

  if (hasBlock) return [...before, ...block, ...after].join(eol) + eol;

  const separator = before.length && before.at(-1).trim() !== "" ? [""] : [];

  return [...before, ...separator, ...block].join(eol) + eol;
}

/**
 * Initialize the site repository when requested and maintain the site `.gitignore`.
 * A project that is already a repository root isn't initialized again. A project inside a larger repository
 * is never initialized: the parent repository stays in charge, and only the `.gitignore` is written.
 *
 * @param {import("./run.js").InstallContext} context Project root, settings, runner, and reporter.
 * @returns {Promise<{repositoryRoot: boolean}>} Whether the project is now the root of a repository.
 * @throws {Error} If `git init` or a file write fails.
 */
export async function setupGit({ rootDir, settings, runCommand, reporter }) {
  const projectRoot = path.resolve(rootDir);
  const gitRoot = await findGitRoot(projectRoot);
  let repositoryRoot = gitRoot === projectRoot;

  reporter.heading("Setting Up Git");

  if (repositoryRoot) {
    reporter.dim("The project is already the root of a Git repository.");
  } else if (gitRoot !== null) {
    reporter.warn(
      `The project is inside the Git repository at ${gitRoot}, so no repository was initialized. Git hooks can't be activated here, because they need the project to be the repository root.`,
    );
  } else if (settings.git.enabled) {
    await runCommand("git", ["init"], { cwd: projectRoot });
    repositoryRoot = true;
  } else {
    reporter.dim("Git initialization was not requested.");
    return { repositoryRoot };
  }

  const filename = await assertProjectPath(rootDir, ".gitignore");
  const previous = await readOptionalFile(filename);
  const content = updateGitignore(previous, gitignoreEntries(settings));

  if (content !== previous) {
    await writeFile(filename, content);
    reporter.success(`${previous === null ? "Created" : "Updated"} .gitignore.`);
  } else reporter.dim("Preserved existing .gitignore.");

  return { repositoryRoot };
}
