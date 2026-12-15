/**
 * Git Setup
 * @file Find Git repository roots, initialize the site and standalone repositories, and maintain Devella's `.gitignore` entries.
 */

import path from "node:path";
import { lstat, writeFile } from "node:fs/promises";
import { standaloneKinds } from "../config/settings.js";
import { readAppliedTooling } from "../config/store.js";
import { parseJson } from "../system/json.js";
import { assertProjectPath } from "../system/paths.js";
import { readOptionalFile } from "./filesystem.js";
import { selectionsPath } from "./integrations/configra.js";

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
 * List the custom themes and plugins the user chose to create.
 *
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @returns {{kind: "theme"|"plugin", path: string}[]} Each child with its project-relative directory.
 */
function customChildren(settings) {
  return ["theme", "plugin"]
    .filter((kind) => settings[kind].custom)
    .map((kind) => ({ kind, path: `wp-content/${kind}s/${settings[kind].customSlug}` }));
}

/**
 * List the custom themes and plugins that the site repository tracks and the site's tooling checks.
 *
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @returns {{kind: "theme"|"plugin", path: string}[]} Site children with their project-relative directories.
 */
export function siteChildren(settings) {
  const standalone = standaloneKinds(settings.tooling.scope);

  return customChildren(settings).filter((child) => !standalone.includes(child.kind));
}

/**
 * List the custom themes and plugins that the tooling scope makes projects of their own.
 * Each has its own Git repository and its own tooling, and the site repository ignores it.
 *
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @returns {{kind: "theme"|"plugin", path: string}[]} Standalone children with their project-relative directories.
 */
export function standaloneChildren(settings) {
  const standalone = standaloneKinds(settings.tooling.scope);

  return customChildren(settings).filter((child) => standalone.includes(child.kind));
}

/**
 * Build the site-level `.gitignore` entries Devella owns.
 * Third-party themes and plugins are ignored, except the children the site repository tracks. A standalone
 * child stays ignored like a third-party one, so the site repository doesn't see the repository inside it.
 * Files that hold machine-specific values, such as Ray's `ray.php`, are ignored too. So is the `wp-config.php`
 * that DDEV manages: DDEV writes it again with new security keys on every start, and everything else in it comes
 * from `.ddev/config.yaml`.
 *
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @param {{kind: "theme"|"plugin", path: string}[]} [children] The children the site repository tracks, which are the site children by default.
 * @param {boolean} [ddevWritesConfig=true] Whether DDEV manages `wp-config.php`, or will once it starts.
 * @returns {string[]} Ignore rules, in the order they must appear.
 */
export function gitignoreEntries(settings, children = siteChildren(settings), ddevWritesConfig = true) {
  const { wordpress } = settings;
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

  if (ddevWritesConfig) entries.push("/wp-config.php");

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
 * Check what a directory holds for Git: a repository of its own, a symbolic link, or neither.
 *
 * @param {string} directory Absolute directory.
 * @returns {Promise<"repository"|"link"|"plain">} What the directory is.
 */
async function inspectDirectory(directory) {
  try {
    if ((await lstat(directory)).isSymbolicLink()) return "link";

    await lstat(path.join(directory, ".git"));
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return "plain";

    throw error;
  }

  return "repository";
}

/**
 * Find the standalone children that the site's tooling still selects, which can't have a repository yet.
 * Configra removes a child's own tooling when the child leaves the site's selections, and it writes nothing
 * below a directory that holds `.git`. So the tooling stage updates the site first and then completes the move.
 *
 * A child that the site's applied record doesn't list was selected by the user through Configra. Devella never
 * removes the user's package, so it refuses that move. Without a record, every child counts as Devella's.
 *
 * @param {import("./run.js").InstallContext} context Project root and settings.
 * @returns {Promise<Record<string, "deferred"|"refused">>} What happens to each moving child, by its path.
 */
async function findMovingChildren({ rootDir, settings }) {
  const children = standaloneChildren(settings);
  const text = children.length ? await readOptionalFile(await assertProjectPath(rootDir, selectionsPath)) : null;

  if (text === null) return {};

  let packages = null;

  try {
    packages = parseJson(text)?.packages ?? [];
  } catch {
    // The tooling stage reports the unreadable file. Until it's fixed, nothing shows that a child may move.
  }

  const recorded = (await readAppliedTooling(rootDir))["."]?.children;
  const moving = {};

  for (const child of children) {
    if (Array.isArray(packages) && !packages.includes(child.path)) continue;

    const users = Array.isArray(packages) && recorded !== undefined && !Object.hasOwn(recorded, child.path);

    moving[child.path] = users ? "refused" : "deferred";
  }

  return moving;
}

/**
 * Write Devella's entries into the site's `.gitignore`.
 * The site repository tracks the site children and each child whose move out isn't complete. A directory with
 * a repository of its own stays ignored whatever the scope says, so it never becomes an embedded repository.
 *
 * @param {import("./run.js").InstallContext} context Project root, settings, and reporter.
 * @param {Record<string, string>} moving Children that the site's tooling still selects, by path.
 * @returns {Promise<void>} Resolves after the file is written, or at once when it doesn't change.
 */
async function writeGitignore({ rootDir, settings, reporter }, moving) {
  const tracked = [];

  for (const child of customChildren(settings)) {
    const standalone = standaloneKinds(settings.tooling.scope).includes(child.kind);

    if (standalone && !Object.hasOwn(moving, child.path)) continue;

    if ((await inspectDirectory(path.join(path.resolve(rootDir), child.path))) !== "repository") tracked.push(child);
  }

  const filename = await assertProjectPath(rootDir, ".gitignore");
  const previous = await readOptionalFile(filename);
  const wpConfig = await readOptionalFile(await assertProjectPath(rootDir, "wp-config.php"));
  // DDEV manages the file only while its marker is in it, and leaves a project's own file alone.
  const ddevWritesConfig = wpConfig === null || wpConfig.includes("#ddev-generated");
  const content = updateGitignore(previous, gitignoreEntries(settings, tracked, ddevWritesConfig));

  if (content !== previous) {
    await writeFile(filename, content);
    reporter.success(`${previous === null ? "Created" : "Updated"} .gitignore.`);
  } else reporter.dim("Preserved existing .gitignore.");
}

/**
 * Warn when the site's repository still tracks files of a child that has its own repository.
 * Ignoring a directory doesn't stop Git from tracking files it already holds from that directory.
 *
 * @param {import("./run.js").InstallContext} context Project root, runner, and reporter.
 * @param {string} child The child's project-relative path.
 * @returns {Promise<void>} Resolves after the check.
 */
async function warnAboutTrackedFiles({ rootDir, runCommand, reporter }, child) {
  const { stdout } = await runCommand("git", ["ls-files", "--", child], {
    cwd: path.resolve(rootDir),
    output: "capture",
    allowFailure: true,
  });

  if (stdout.trim()) {
    reporter.warn(
      `The site's repository still tracks files in ${child}, which now has its own repository. Run \`git rm -r --cached ${child}\` in the site's repository to stop tracking them there.`,
    );
  }
}

/**
 * Give a standalone child a Git repository of its own, unless it already has one.
 *
 * @param {import("./run.js").InstallContext} context Project root, runner, and reporter.
 * @param {string} child The child's project-relative path.
 * @returns {Promise<boolean>} Whether the child is now a repository root. A symbolically linked child is left alone, because its repository is wherever the link points.
 * @throws {Error} If `git init` fails.
 */
async function initializeChild({ rootDir, runCommand, reporter }, child) {
  const state = await inspectDirectory(path.join(path.resolve(rootDir), child));

  if (state === "link") {
    reporter.warn(
      `${child} is a symbolic link, so Devella leaves it alone. Set up Git and run Configra in the repository the link points to.`,
    );

    return false;
  }

  if (state === "repository") reporter.dim(`${child} already has its own Git repository.`);
  else {
    await runCommand("git", ["init"], { cwd: await assertProjectPath(rootDir, child) });
    reporter.success(`Initialized a Git repository in ${child}.`);
  }

  return true;
}

/**
 * Complete the move of children that the site's tooling no longer selects: give each its repository, ignore it
 * in the site's `.gitignore`, and warn about files the site's repository still tracks.
 *
 * @param {import("./run.js").InstallContext} context Project root, settings, runner, reporter, and the Git stage's result, which this updates.
 * @returns {Promise<void>} Resolves after every deferred child has moved.
 * @throws {Error} If `git init` or the file write fails.
 */
export async function finishMoves(context) {
  const { git } = context;
  const deferred = Object.keys(git.moving).filter((child) => git.moving[child] === "deferred");

  for (const child of deferred) {
    if (await initializeChild(context, child)) git.children[child] = true;

    delete git.moving[child];
  }

  if (!deferred.length) return;

  await writeGitignore(context, git.moving);
  for (const child of deferred) await warnAboutTrackedFiles(context, child);
}

/**
 * Initialize the site repository when requested, maintain the site `.gitignore`, and give each standalone
 * child a repository of its own.
 * A project that is already a repository root isn't initialized again. A project inside a larger repository
 * is never initialized: the parent repository stays in charge, and only the `.gitignore` is written. A child
 * that the site's tooling still selects keeps its place in the site's repository until the tooling stage moves it.
 *
 * @param {import("./run.js").InstallContext} context Project root, settings, runner, and reporter.
 * @returns {Promise<{repositoryRoot: boolean, children: Record<string, boolean>, moving: Record<string, "deferred"|"refused">}>} Whether the project is now the root of a repository, each standalone child that is one, by its path, and the children that the site's tooling still selects.
 * @throws {Error} If `git init` or a file write fails.
 */
export async function setupGit(context) {
  const { rootDir, settings, runCommand, reporter } = context;
  const projectRoot = path.resolve(rootDir);
  const gitRoot = await findGitRoot(projectRoot);
  let repositoryRoot = gitRoot === projectRoot;

  reporter.heading("Setting Up Git");

  if (repositoryRoot) {
    reporter.dim("The project is already the root of a Git repository.");
  } else if (gitRoot !== null) {
    reporter.warn(
      `The project is inside the Git repository at ${gitRoot}, so no repository was initialized for the site. Git hooks can't be activated for it, because they need the project to be the repository root.`,
    );
  } else if (settings.git.enabled) {
    await runCommand("git", ["init"], { cwd: projectRoot });
    repositoryRoot = true;
  } else {
    reporter.dim("Git initialization was not requested.");
    return { repositoryRoot, children: {}, moving: {} };
  }

  const moving = await findMovingChildren(context);
  const children = {};

  for (const { path: child } of standaloneChildren(settings)) {
    if (!Object.hasOwn(moving, child) && (await initializeChild(context, child))) children[child] = true;
  }

  // The entries follow the repositories, because a directory that holds one is always ignored.
  await writeGitignore(context, moving);

  // A repository that existed before this run may track files of a child that is ignored now.
  for (const { path: child } of gitRoot === null ? [] : customChildren(settings)) {
    const state = await inspectDirectory(path.join(projectRoot, child));

    if (state === "repository") await warnAboutTrackedFiles(context, child);
  }

  return { repositoryRoot, children, moving };
}
