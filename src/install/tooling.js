/**
 * Development Tooling
 * @file Set up linting, formatting, and Git hooks with Configra once WordPress is installed.
 *
 * Devella passes its own selections to Configra only on a target's first run. After that, Configra's saved
 * `.configra/config.json` is the source of truth: Devella reads it, changes only what it owns, and leaves the
 * user's changes and the fields Configra maintains as they are.
 */

import { lstat, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { childLocalScope, standaloneKinds } from "../config/settings.js";
import { configFilename, readAppliedTooling, saveAppliedTooling } from "../config/store.js";
import { detectJsonStyle, parseJson, stringifyJson } from "../system/json.js";
import { assertProjectPath } from "../system/paths.js";
import { readOptionalFile } from "./filesystem.js";
import { finishMoves, siteChildren, standaloneChildren } from "./git.js";
import { documentVersion, runConfigra, selectionsPath, ToolingError } from "./integrations/configra.js";

/** The root files Devella writes that the site's Prettier check covers. */
export const formattedRootFiles = Object.freeze(["composer.json", configFilename, "wp-cli.yml"]);

/** The line Devella prints in place of Configra's warnings that the PHP tools have nothing to check. */
export const phpChecksNotice = "The PHP checks start once the site has a custom theme or plugin.";

/**
 * The conflict actions Devella offers, with the wording of each choice.
 * Configra's change can be a deletion, and nothing in a conflict but its message tells one from an overwrite,
 * so the choice itself says so.
 */
export const conflictChoices = Object.freeze({
  retain: "Keep the project's content",
  replace: "Apply Configra's change, which may overwrite or delete this file or field without a backup",
});

/** The choice that leaves a conflict undecided and stops the tooling stage. */
export const stopChoice = "Stop and decide later";

/**
 * Diagnostics that Devella's own messages stand in for.
 * The conflict codes' messages name Configra flags the user never passes, and the message of a failed install
 * names a Configra command, where rerunning Devella is the way to retry.
 */
const handledDiagnostics = new Set([
  "INSTALL_FAILED",
  "APPLY_CONFLICTS_UNRESOLVED",
  "PLAN_DECISION_UNKNOWN",
  "PLAN_DECISION_NOT_OFFERED",
]);

/** Configra's tools that check only the packages of a site, so none of them has anything to check without one. */
const phpTools = new Set(["php-lint", "phpcs", "php-compatibility", "phpstan"]);

/** How a failed install names its package manager. Any other manager is shown by the name Configra gives it. */
const managerNames = Object.freeze({ npm: "npm", composer: "Composer" });

/** How the reporter shows each diagnostic severity. */
const severityMethods = Object.freeze({ error: "error", warning: "warn", info: "info" });

/**
 * @typedef {object} ToolingTarget A directory Configra runs in, with what Devella selects for it.
 * @property {string} path Project-relative path of the directory, or `.` for the site root.
 * @property {"wordpress-site"|"wordpress-plugin"|"wordpress-theme"} preset Configra project preset.
 * @property {Record<string, {prefix: string, textDomain: string}>} children The custom themes and plugins Devella selects, keyed by their path inside the target. A standalone theme or plugin is its own target and has the key `.`.
 * @property {boolean} gitRoot Whether the target is the root of a Git repository, which hooks need.
 * @property {"nested"} [layout] Configra's layout for child-local tooling. Nothing stands for its default, the single layout.
 */

/**
 * Describe a target in a message.
 *
 * @param {ToolingTarget} target Tooling target.
 * @returns {string} "the site" or the target's path.
 */
const targetLabel = (target) => (target.path === "." ? "the site" : target.path);

/**
 * Read the values Devella passes to Configra for a custom theme or plugin.
 * PHPCS then checks the prefix Devella generated, not one Configra guesses from the directory's name.
 *
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @param {"theme"|"plugin"} kind Custom directory type.
 * @returns {{prefix: string, textDomain: string}} The namespace or function prefix, and the slug as the text domain.
 */
export function childValues(settings, kind) {
  const { customNamespace, customFunctionPrefix, customSlug } = settings[kind];

  return { prefix: customNamespace ?? customFunctionPrefix, textDomain: customSlug };
}

/**
 * Read the commit-message mode Devella passes to Configra.
 * The question is skipped when hooks are off, which leaves Configra's own default.
 *
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @returns {string|undefined} `plain`, `conventional`, or `off`, or undefined when the question wasn't asked.
 */
export function commitMessageMode(settings) {
  return settings.tooling.hooks ? settings.tooling.commitMessages?.toLowerCase() : undefined;
}

/**
 * Explain why the site's tooling can't check a child, if it can't.
 * Configra rejects a package that is its own Git repository or a symbolic link.
 *
 * @param {string} rootDir Absolute project directory.
 * @param {string} relative The child's project-relative path.
 * @param {Record<string, object>} applied What earlier runs applied, by target path.
 * @returns {Promise<string|null>} A notice, or null when the child can be a package of the site.
 */
async function leftOutNotice(rootDir, relative, applied) {
  const directory = path.join(rootDir, relative);

  try {
    if ((await lstat(directory)).isSymbolicLink()) {
      return `${relative} is a symbolic link, so the site's tooling leaves it out. Run Configra in the repository the link points to.`;
    }

    await lstat(path.join(directory, ".git"));
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;

    throw error;
  }

  if (Object.hasOwn(applied, relative)) {
    return `${relative} is a standalone project, and Devella doesn't move one back to the site. It keeps its own Git repository and tooling, and the site ignores it.`;
  }

  return `${relative} has its own Git repository, so the site's tooling leaves it out. To set it up as a project of its own, choose a standalone scope for it.`;
}

/**
 * Describe the site as a tooling target, when the selected scope gives it a run.
 *
 * @param {import("./run.js").InstallContext} context Project root, settings, reporter, and the Git stage's result.
 * @param {Record<string, object>} applied What earlier runs applied, by target path.
 * @returns {Promise<ToolingTarget|null>} The site's target, or null when a standalone scope leaves the site without tooling.
 */
async function siteTarget({ rootDir, settings, reporter, git }, applied) {
  const children = {};

  for (const child of siteChildren(settings)) {
    const notice = await leftOutNotice(rootDir, child.path, applied);

    if (notice) reporter.warn(notice);
    else children[child.path] = childValues(settings, child.kind);
  }

  // In a standalone scope, the site gets a run only for the children it keeps, or when it already has tooling,
  // which may still select a child that moved out.
  if (standaloneKinds(settings.tooling.scope).length && !Object.keys(children).length) {
    if ((await readOptionalFile(path.join(rootDir, selectionsPath))) === null) return null;
  }

  return {
    path: ".",
    preset: "wordpress-site",
    children,
    gitRoot: !!git?.repositoryRoot,
    ...(settings.tooling.scope === childLocalScope ? { layout: "nested" } : {}),
  };
}

/**
 * List the standalone children that are tooling targets of their own.
 * The Git stage's result leaves out a symbolically linked child and one that the site's tooling still selects.
 *
 * @param {import("./run.js").InstallContext} context Settings and the Git stage's result.
 * @returns {ToolingTarget[]} One target for each standalone child with its own repository.
 */
function standaloneTargets({ settings, git }) {
  return standaloneChildren(settings)
    .filter((child) => git?.children?.[child.path])
    .map((child) => ({
      path: child.path,
      preset: `wordpress-${child.kind}`,
      children: { ".": childValues(settings, child.kind) },
      gitRoot: true,
    }));
}

/**
 * Build the selections for a target's first run, as a Configra config document.
 * It holds only what Devella decides, so everything else keeps the preset's defaults.
 *
 * @param {ToolingTarget} target Tooling target.
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @returns {object} Config document without `$schema`, which Configra writes itself.
 */
export function buildSelections(target, settings) {
  const paths = Object.keys(target.children);
  const commitMessages = commitMessageMode(settings);

  return {
    version: documentVersion,
    project: target.preset,
    // Configra's own default is the single layout, so only child-local tooling names one.
    ...(target.layout ? { layout: target.layout } : {}),
    ...(target.preset === "wordpress-site" && paths.length ? { packages: paths } : {}),
    ...(commitMessages ? { commitMessages } : {}),
    ...(paths.length ? { wordpress: { packages: structuredClone(target.children) } } : {}),
  };
}

/**
 * Build the record of what a run applied to a target.
 * The children are an object keyed by path, because the saved configuration holds no arrays.
 *
 * @param {ToolingTarget} target Tooling target.
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @returns {{scope: string, commitMessages?: string, children: object}} The applied record.
 */
export function appliedRecord(target, settings) {
  const commitMessages = commitMessageMode(settings);

  return {
    scope: settings.tooling.scope,
    ...(commitMessages ? { commitMessages } : {}),
    children: structuredClone(target.children),
  };
}

/**
 * Apply Devella's changes to Configra's saved selections without touching anything else.
 * Devella owns the packages it created, with their prefix and text domain, and the commit-message mode and
 * the site's layout when its answer for either changes. The applied record tells its packages from the
 * user's, and holds the answers of the last run.
 *
 * @param {object} saved Configra's saved selections.
 * @param {ToolingTarget} target Tooling target.
 * @param {import("../config/normalize.js").InstallSettings} settings Normalized settings.
 * @param {{scope?: string, commitMessages?: string, children?: object}} [applied] What the last run applied to the target.
 * @returns {object} The merged selections, equal to `saved` when Devella has nothing to change.
 */
export function mergeSelections(saved, target, settings, applied) {
  const merged = structuredClone(saved);
  const before = applied?.children ?? {};
  const removed = Object.keys(before).filter((child) => !Object.hasOwn(target.children, child));
  const added = Object.keys(target.children).filter((child) => !Object.hasOwn(before, child));

  if (target.preset === "wordpress-site" && (removed.length || added.length)) {
    const packages = (Array.isArray(merged.packages) ? merged.packages : []).filter(
      (entry) => !removed.includes(entry),
    );

    merged.packages = [...packages, ...added.filter((child) => !packages.includes(child))];
  }

  for (const child of removed) {
    delete merged.wordpress?.packages?.[child];

    // Configra writes the project of a nested child. An entry with settings of the user's stays, and Configra
    // drops it with a warning, so the user learns which settings went with the child.
    if (Object.keys(merged.overrides?.[child] ?? {}).every((key) => key === "project")) {
      delete merged.overrides?.[child];
    }
  }

  for (const [child, values] of Object.entries(target.children)) {
    // A value the user changed through Configra stays, unless Devella's own answer changed too.
    if (isDeepStrictEqual(before[child], values)) continue;

    merged.wordpress ??= {};
    merged.wordpress.packages ??= {};
    merged.wordpress.packages[child] = { ...merged.wordpress.packages[child], ...values };
  }

  const commitMessages = commitMessageMode(settings);

  if (commitMessages && commitMessages !== applied?.commitMessages) merged.commitMessages = commitMessages;

  if (target.preset === "wordpress-site") {
    // The layout follows the scope answer only when that answer changed, so a layout the user chose through
    // Configra stays. Without a record, Devella adds the nested layout it was asked for and never takes one away.
    const changed = applied ? applied.scope !== settings.tooling.scope : !!target.layout;

    // Configra saves no layout for its default, so every scope but child-local tooling takes the field out.
    if (changed && target.layout) merged.layout = target.layout;
    else if (changed) delete merged.layout;
  }

  return merged;
}

/**
 * Print a result's diagnostics, which with `--json` arrive only in the document.
 * A site whose selections hold no packages leaves out the expected warnings about the PHP tools and prints one
 * line instead. The warning names its tool only in its message, so the warnings are counted: without packages,
 * each selected PHP tool has one, and any more are about other tools. Then every one is printed, as it is with a
 * package of the user's.
 *
 * @param {{reporter: object}} context Reporter.
 * @param {boolean} withoutPackages Whether the run was for a site whose selections hold no packages.
 * @param {object} document Configra's result document.
 * @returns {void}
 */
function reportDiagnostics({ reporter }, withoutPackages, document) {
  const idle = document.diagnostics.filter(({ code }) => code === "SELECTION_TOOL_NOTHING_TO_CHECK").length;
  const selected = (document.selections?.tools ?? []).filter((tool) => phpTools.has(tool)).length;
  const onlyPhp = withoutPackages && idle > 0 && idle <= selected;

  for (const { code, severity, message, path: where } of document.diagnostics) {
    // Devella's notice for a newer release's state shows this message itself.
    if (handledDiagnostics.has(code) || code === "STATE_VERSION_NEWER") continue;

    if (onlyPhp && code === "SELECTION_TOOL_NOTHING_TO_CHECK") continue;

    reporter[severityMethods[severity] ?? "info"](`Configra ${severity}: ${message}${where ? ` (${where})` : ""}`);
  }

  if (onlyPhp) reporter.dim(phpChecksNotice);
}

/**
 * Classify a result from the document's fields and Configra's exit code.
 * Diagnostics are matched by their code, never by their message.
 *
 * @param {object} document Configra's result document.
 * @param {number} exitCode Configra's exit code.
 * @returns {{kind: "done"|"newer-state"|"stale-decision"|"conflicts"|"dependencies"|"hooks"|"hooks-blocked"|"failed", undecided?: object[], manager?: string, cwd?: string, message?: string}} What happened, with the undecided conflicts, the failed install's package manager, nested child, and explanation, or Configra's message about the newer release.
 */
export function classifyResult(document, exitCode) {
  const codes = new Set(document.diagnostics.map((diagnostic) => diagnostic.code));
  const newer = document.diagnostics.find((diagnostic) => diagnostic.code === "STATE_VERSION_NEWER");

  // Configra exits with 1 for these, so they are read before the exit code.
  if (newer) return { kind: "newer-state", message: newer.message };

  if (codes.has("PLAN_DECISION_UNKNOWN") || codes.has("PLAN_DECISION_NOT_OFFERED")) return { kind: "stale-decision" };

  const undecided = document.conflicts.filter((conflict) => conflict.decision === undefined);

  if ((document.status === "conflicts" || exitCode === 2) && undecided.length) return { kind: "conflicts", undecided };

  const failed = (document.phases ?? []).find((phase) => phase.status === "failed");

  if (failed?.phase === "install") {
    const { manager, cwd, message } = failed;

    return { kind: "dependencies", manager, ...(cwd && cwd !== "." ? { cwd } : {}), message };
  }

  if (failed?.phase === "activate-hooks") return { kind: "hooks" };

  const stopped = !(document.phases ?? []).some((phase) => phase.status === "done");

  // Configra checks that it can activate the hooks before it writes anything, and reports why it can't.
  if (stopped && document.diagnostics.some(({ code, severity }) => severity === "error" && code.startsWith("HOOKS_"))) {
    return { kind: "hooks-blocked" };
  }

  return exitCode === 0 && document.status !== "error" ? { kind: "done" } : { kind: "failed" };
}

/**
 * Ask what to do with each undecided conflict.
 *
 * @param {import("./run.js").InstallContext} context Prompt, reporter, and whether a terminal is attached.
 * @param {ToolingTarget} target Tooling target.
 * @param {object[]} conflicts Undecided conflicts from the last result.
 * @returns {Promise<string[]>} One `<id>=<action>` value for each conflict.
 * @throws {ToolingError} If the user stops, or no terminal is attached.
 * @throws {import("../cli/wizard.js").CancelledError} If the user interrupts a prompt.
 */
async function askAboutConflicts({ prompt, reporter, interactive }, target, conflicts) {
  const count = `${conflicts.length} ${conflicts.length === 1 ? "conflict needs" : "conflicts need"} a decision`;
  const rerun = "Rerun `devella install` in a terminal, which asks about each one.";

  if (!interactive || !prompt) {
    throw new ToolingError(`${count} before Configra can set up the tooling for ${targetLabel(target)}. ${rerun}`, {
      kind: "conflicts",
    });
  }

  reporter.warn(`${count} before Configra can set up the tooling for ${targetLabel(target)}.`);
  const decisions = [];

  for (const conflict of conflicts) {
    // The message is Configra's, shown as written. Only the ID, the options, and the decision are read.
    reporter.info(`${conflict.path}: ${conflict.message}`);
    const actions = Object.keys(conflictChoices).filter((action) => conflict.options.includes(action));

    const { decision } = await prompt({
      type: "select",
      name: "decision",
      message: `What should happen to ${conflict.path}?`,
      choices: [...actions.map((action) => conflictChoices[action]), stopChoice],
    });

    const action = actions.find((entry) => conflictChoices[entry] === decision);

    if (!action) {
      throw new ToolingError(`The tooling for ${targetLabel(target)} wasn't set up, because ${count}. ${rerun}`, {
        kind: "conflicts",
      });
    }

    // One argument for each decision. Configra splits it at the last `=`, because an ID can hold one.
    decisions.push(`${conflict.id}=${action}`);
  }

  return decisions;
}

/**
 * Run Configra for a target, asking about conflicts and running again with the answers.
 * The two runs follow each other at once, so a decision Configra no longer accepts, or a new conflict, means
 * the project changed in between. Devella then plans again once.
 *
 * @param {import("./run.js").InstallContext} context Install context.
 * @param {ToolingTarget} target Tooling target.
 * @param {string[]} args Configra's arguments without decisions.
 * @param {{directory: string, withoutPackages: boolean}} run The target's absolute directory, and whether it's a site whose selections hold no packages.
 * @returns {Promise<ReturnType<typeof classifyResult> & {document: object}>} The final result's classification and document.
 * @throws {ToolingError} If conflicts stay undecided.
 */
async function runWithDecisions(context, target, args, { directory, withoutPackages }) {
  /**
   * Run Configra once and report its diagnostics.
   *
   * @param {string[]} decisions `<id>=<action>` values to pass.
   * @returns {Promise<ReturnType<typeof classifyResult> & {document: object}>} The result's classification and document.
   */
  const run = async (decisions) => {
    const decisionArgs = decisions.flatMap((decision) => ["--decision", decision]);
    const { document, exitCode } = await runConfigra(context, [...args, ...decisionArgs], directory);

    reportDiagnostics(context, withoutPackages, document);

    return { ...classifyResult(document, exitCode), document };
  };

  for (let attempt = 1; ; attempt++) {
    const planned = await run([]);

    if (planned.kind !== "conflicts") return planned;

    const decided = await run(await askAboutConflicts(context, target, planned.undecided));

    if (decided.kind !== "conflicts" && decided.kind !== "stale-decision") return decided;

    if (attempt === 2) {
      throw new ToolingError(
        `The files Configra asked about in ${targetLabel(target)} changed twice while the tooling was being set up. Rerun \`devella install\` once nothing else is changing them.`,
        { kind: "conflicts" },
      );
    }

    context.reporter.warn("The project changed after Configra listed its conflicts, so Devella is checking again.");
  }
}

/**
 * Format the root files Devella writes with the project's own Prettier, so they pass the site's checks.
 * Prettier is run from the target's `node_modules` with Node.js, because the runner uses no shell.
 *
 * @param {import("./run.js").InstallContext} context Project root, runner, and reporter.
 * @returns {Promise<void>} Resolves after the pass, or at once when Prettier isn't selected or installed.
 */
async function formatRootFiles({ rootDir, runCommand, reporter }) {
  const saved = await readOptionalFile(path.join(rootDir, selectionsPath));
  let tools;

  try {
    tools = saved === null ? null : parseJson(saved)?.tools;
  } catch {
    return;
  }

  // A saved list replaces Configra's default tools, which include Prettier.
  if (Array.isArray(tools) && !tools.includes("prettier")) return;

  const directory = path.join(rootDir, "node_modules", "prettier");
  const manifestText = await readOptionalFile(path.join(directory, "package.json"));

  if (manifestText === null) return;

  let bin;

  try {
    const manifest = parseJson(manifestText);

    bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.prettier;
  } catch {
    return;
  }

  if (typeof bin !== "string") return;

  const files = [];

  for (const file of formattedRootFiles) {
    if ((await readOptionalFile(path.join(rootDir, file))) !== null) files.push(file);
  }

  if (!files.length) return;

  const result = await runCommand(process.execPath, [path.resolve(directory, bin), "--write", ...files], {
    cwd: rootDir,
    output: "capture",
    allowFailure: true,
  });

  if (result.exitCode !== 0) {
    reporter.warn(
      `Prettier couldn't format ${files.join(", ")}, so the site's formatting check may fail on them. ${(result.stderr || result.stdout).trim()}`.trim(),
    );
  }
}

/**
 * Set up or update the tooling of one target.
 *
 * @param {import("./run.js").InstallContext} context Install context.
 * @param {ToolingTarget} target Tooling target.
 * @param {object} [applied] What the last run applied to the target.
 * @param {(document: object) => Promise<void>} [onApplied] Called with the result document once Configra's changes are written, also when an install or the hooks fail afterwards.
 * @returns {Promise<"configured"|"left-alone">} Whether Configra set the target up, or Devella left it alone.
 * @throws {ToolingError} If the tooling couldn't be set up.
 */
async function configureTarget(context, target, applied, onApplied) {
  const { rootDir, settings, reporter } = context;
  const label = targetLabel(target);
  const directory = target.path === "." ? path.resolve(rootDir) : await assertProjectPath(rootDir, target.path);
  const selectionsFile = path.posix.join(target.path, selectionsPath);
  const text = await readOptionalFile(await assertProjectPath(rootDir, selectionsFile));
  let command = "init";
  let selections = buildSelections(target, settings);
  let saved = null;

  if (text !== null) {
    try {
      saved = parseJson(text);
    } catch {
      saved = null;
    }

    if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
      throw new ToolingError(
        `${selectionsFile} isn't a JSON object, so the tooling for ${label} wasn't touched. Fix the file or delete it, then rerun \`devella install\`.`,
      );
    }

    if (saved.version !== documentVersion) {
      reporter.warn(
        `${selectionsFile} has version ${JSON.stringify(saved.version)}, and this Devella release reads version ${documentVersion}, so the tooling for ${label} was left alone.`,
      );

      return "left-alone";
    }

    if (saved.project !== target.preset) {
      reporter.warn(
        `${selectionsFile} uses Configra's ${JSON.stringify(saved.project)} preset, not ${target.preset}, so the tooling for ${label} was left alone.`,
      );

      return "left-alone";
    }

    const merged = mergeSelections(saved, target, settings, applied);

    command = "update";
    // An unchanged rerun passes no file, so Configra's saved selections decide everything.
    selections = isDeepStrictEqual(merged, saved) ? null : merged;
  }

  let hooks = !!settings.tooling.hooks && target.gitRoot;

  // Activation needs the lefthook tool, which is one of Configra's defaults unless a saved list leaves it out.
  if (hooks && Array.isArray(saved?.tools) && !saved.tools.includes("lefthook")) {
    reporter.warn(`Git hooks weren't activated for ${label}, because ${selectionsFile} no longer selects lefthook.`);
    hooks = false;
  }

  const scratch = selections ? await mkdtemp(path.join(tmpdir(), "devella-configra-")) : null;

  try {
    const configArgs = [];

    if (selections) {
      const file = path.join(scratch, "selections.json");

      // The merged copy keeps the saved file's byte-order mark, indentation, and line endings.
      await writeFile(file, stringifyJson(selections, detectJsonStyle(text)), { mode: 0o600 });
      configArgs.push("--config", file);
    }

    const args = [
      command,
      "--cwd",
      directory,
      ...configArgs,
      "--json",
      "--install",
      ...(hooks ? ["--install-hooks"] : []),
    ];
    const result = await runWithDecisions(context, target, args, {
      directory,
      withoutPackages: target.preset === "wordpress-site" && !(selections ?? saved).packages?.length,
    });

    const apply = result.document.phases?.find((phase) => phase.phase === "apply");

    // Configra saves the selections while it applies, so the record follows even when an install fails after it.
    // With the older record, a child added in this run would pass for the user's package on the next one.
    if (apply?.status === "done" || apply?.status === "skipped") {
      await saveAppliedTooling(rootDir, target.path, appliedRecord(target, settings));
      await onApplied?.(result.document);
    }

    if (result.kind === "newer-state") {
      // Configra's message names its release and how to run it directly.
      reporter.warn(
        `${result.message} Devella left the tooling for ${label} alone. Upgrading Devella brings a newer Configra with it.`,
      );

      return "left-alone";
    }

    if (result.kind === "dependencies") {
      const manager = managerNames[result.manager] ?? result.manager ?? "the package manager";
      const where = result.cwd ? ` in ${result.cwd}` : "";
      const reason = result.message ? ` ${result.message}` : "";

      throw new ToolingError(
        `Configra wrote the tooling files for ${label}, but the ${manager} install${where} failed.${reason} Rerun \`devella install\` to try again.`,
        { kind: "dependencies" },
      );
    }

    if (result.kind === "hooks") {
      throw new ToolingError(
        `The tooling for ${label} is set up, but its Git hooks couldn't be activated. Fix the problem reported above, then rerun \`devella install\`.`,
        { kind: "hooks" },
      );
    }

    if (result.kind === "hooks-blocked") {
      throw new ToolingError(
        `Configra stopped before it set up the tooling for ${label}, because its Git hooks can't be activated there. Fix the problem reported above, or answer no to the Git hooks question, then rerun \`devella install\`.`,
        { kind: "hooks" },
      );
    }

    if (result.kind !== "done") {
      throw new ToolingError(
        `Configra couldn't set up the tooling for ${label}. Fix the problem reported above, then rerun \`devella install\`.`,
      );
    }
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }

  // The pass follows the record's write, so that write is formatted too.
  if (target.path === ".") await formatRootFiles(context);

  reporter.success(`Development tooling is set up for ${label}${hooks ? ", with its Git hooks active" : ""}.`);

  return "configured";
}

/**
 * Delete a standalone child's `composer.json` before its first run when nothing is left in it.
 * Configra takes its own fields out of the file when the child leaves child-local tooling, which leaves `{}` when
 * Configra created it. An empty object has no indentation to keep, so Configra would fill it with two spaces, and
 * the child's Prettier check, which expects tabs, would fail. It creates a missing file with the right ones.
 *
 * @param {import("./run.js").InstallContext} context Project root.
 * @param {ToolingTarget} target Standalone child.
 * @returns {Promise<void>} Resolves once an empty file is gone. Any other file is left alone.
 */
async function removeEmptyComposerFile({ rootDir }, target) {
  if ((await readOptionalFile(await assertProjectPath(rootDir, `${target.path}/${selectionsPath}`))) !== null) return;

  const file = await assertProjectPath(rootDir, `${target.path}/composer.json`);
  const text = await readOptionalFile(file);

  if (text !== null && /^\uFEFF?\s*\{\s*\}\s*$/.test(text)) await rm(file);
}

/**
 * List the children that had tooling of their own until a run removed it.
 *
 * @param {object} document Configra's result document.
 * @returns {string[]} The children's project-relative paths.
 */
const toolingRemovedFrom = (document) =>
  document.diagnostics.filter(({ code }) => code === "PLAN_PACKAGE_TOOLING_REMOVED").map(({ path: child }) => child);

/**
 * Say which installed `vendor/` directories the site's repository sees after a switch to the site's root tooling.
 * Configra's lines in a child's `.gitignore` went with the child's own tooling, and the root's lines ignore
 * `/vendor/` only at the root.
 *
 * @param {import("./run.js").InstallContext} context Project root and reporter.
 * @param {string[]} children Site children that no longer have tooling of their own.
 * @returns {Promise<void>} Resolves after the notice.
 */
async function warnAboutVendor({ rootDir, reporter }, children) {
  const directories = [];

  for (const child of children) {
    const directory = path.posix.join(child, "vendor");

    try {
      if ((await lstat(path.join(rootDir, directory))).isDirectory()) directories.push(`${directory}/`);
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    }
  }

  if (directories.length) {
    reporter.warn(
      `Delete ${directories.join(" and ")} before the next commit if nothing else needs it. The site's .gitignore doesn't ignore it now that the site's root tooling checks that directory.`,
    );
  }
}

/**
 * Set up the site's tooling, then complete the moves that waited for it.
 * Configra can remove what it owns inside a child only while the child has no repository of its own, so the
 * child gets its repository after the site's update has dropped it.
 *
 * @param {import("./run.js").InstallContext} context Install context with the Git stage's result.
 * @param {ToolingTarget|null} target The site's target, or null when it gets no run.
 * @param {Record<string, object>} applied What earlier runs applied, by target path.
 * @returns {Promise<string[]>} The moved children that had child-local tooling, whose files their new tooling uses.
 * @throws {ToolingError} If the site's tooling couldn't be set up.
 */
async function configureSite(context, target, applied) {
  const { reporter, git } = context;
  const moving = Object.keys(git?.moving ?? {}).filter((child) => git.moving[child] === "deferred");
  const refused = Object.keys(git?.moving ?? {}).filter((child) => git.moving[child] === "refused");

  for (const child of refused) {
    reporter.warn(
      `${child} wasn't made a standalone project, because it was added to the site's tooling through Configra, and Devella doesn't remove packages it didn't add. Deselect it through Configra first, then rerun \`devella install\`.`,
    );
  }

  if (!target) return [];

  for (const child of moving) {
    reporter.warn(
      `${child} becomes a standalone project, so it leaves the site's tooling first. The site's own tooling stays in place.`,
    );
  }

  let reused = [];

  /** Say that the moves wait, because a child gets no repository while the site's tooling still selects it. */
  const reportWaiting = () => {
    for (const child of moving) {
      // A rerun doesn't report the removal again, so this is the only chance to say that the files are needed.
      const keep = reused.includes(child)
        ? " Keep the files that the warnings above say to delete there, because its standalone tooling uses them."
        : "";

      reporter.warn(
        `${child} wasn't made a standalone project yet, because the update that takes it out of the site's tooling wasn't completed. Once the problem reported here is fixed, rerun \`devella install\`.${keep}`,
      );
    }
  };

  /**
   * Act on the child-local tooling that the run removed.
   *
   * @param {object} document Configra's result document.
   * @returns {Promise<void>} Resolves after the notice about `vendor/`.
   */
  const onApplied = async (document) => {
    const removed = toolingRemovedFrom(document);

    reused = removed.filter((child) => moving.includes(child));
    await warnAboutVendor(
      context,
      removed.filter((child) => Object.hasOwn(target.children, child)),
    );
  };

  let outcome;

  try {
    outcome = await configureTarget(context, target, applied["."], onApplied);
  } catch (error) {
    if (error instanceof ToolingError) reportWaiting();

    throw error;
  }

  if (outcome === "left-alone") reportWaiting();
  else if (moving.length) await finishMoves(context);

  return reused;
}

/**
 * Set up development tooling with Configra for each target of the selected scope.
 * The stage runs after WordPress is installed, so a tooling failure never blocks a working site.
 *
 * @param {import("./run.js").InstallContext} context Project root, settings, runner, reporter, prompt, the installed Configra, and the Git stage's result.
 * @returns {Promise<{ran: boolean}>} Whether the stage ran.
 * @throws {ToolingError} If a target's tooling couldn't be set up.
 */
export async function setupTooling(context) {
  const { rootDir, settings, reporter, configra } = context;

  if (!settings.tooling.enabled || !configra) return { ran: false };

  reporter.heading("Setting Up Development Tooling");
  const applied = await readAppliedTooling(rootDir);

  // The site comes first, so a child that becomes standalone leaves the site's selections before its own run.
  const reused = await configureSite(context, await siteTarget(context, applied), applied);

  for (const target of standaloneTargets(context)) {
    await removeEmptyComposerFile(context, target);
    const outcome = await configureTarget(context, target, applied[target.path]);

    if (outcome === "configured" && reused.includes(target.path)) {
      reporter.info(
        `Keep the files that the warnings above say to delete in ${target.path}. Its new standalone tooling uses them.`,
      );
    }
  }

  return { ran: true };
}

export { ToolingError };
