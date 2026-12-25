# Architecture

The project uses native JavaScript ESM with no compilation step. The package exposes the `devella` executable. Its import-safe main module supports internal testing; its functions are not a versioned public library API.

## Module ownership

| Location                   | Responsibility                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `bin/devella.js`           | Read process arguments and the project directory, await the CLI, and set the process exit code.                           |
| `src/cli`                  | Parse aliases, choose an action, drive the wizard, and render terminal output. Command metadata does not import handlers. |
| `src/config`               | Define fields, validate answers and saved values, normalize execution settings, and persist configuration.                |
| `src/install`              | Run the ordered installation stages and implement project, Composer, starter, Git, DDEV, WordPress, and tooling behavior. |
| `src/install/templates`    | Render generated files from explicit inputs, with appropriate PHP, JSON, and YAML serialization.                          |
| `src/system`               | Run external processes, resolve project paths with symlink checks, compare versions, and read and write JSON files.       |
| `tests`                    | Exercise contracts with temporary projects, fixture YAML, real harmless subprocesses, and simulated installer commands.   |
| `scripts/check-package.js` | Install an actual package tarball outside the checkout and verify its executable and runtime imports.                     |
| `scripts/test-install.js`  | Run `devella install` end to end with Docker and DDEV in a throwaway project, and remove it afterwards.                   |
| `scripts/test-vm.js`       | Run the tests that install packages in fresh macOS and Ubuntu Tart VMs, and delete the VMs afterwards.                    |

Use direct imports. Configuration metadata does not import terminal components or executable handlers. Installation stages receive their state rather than importing a singleton. Informational CLI actions do not load installation handlers or Enquirer.

## Data and control flow

`runCli(argv, dependencies)` parses an explicit argument array, validates it, and returns an exit code. The executable wrapper is the only place that reads `process.argv` and sets `process.exitCode`.

The installer looks up the facts that decide which questions apply, the nearest Git root through a `.git` search and whether Configra can be found, and passes them to the schema as its environment, so the schema itself reads no environment state. The wizard clones reusable saved settings, validates known enabled fields, and returns new raw settings. Unknown and deferred values remain in this raw representation for persistence. Passwords are always recollected. Enquirer cancellation is translated to `CancelledError`; helpers never terminate the process.

`normalizeSettings` projects raw settings into a fresh execution object containing only enabled, known, valid fields. It converts paths to project-relative paths, normalizes environment/development modes, and resolves debug dependencies. This object is never saved over the original representation.

The installer passes one context to its stages, in this order: preflight, project files, Composer, starters, Git, DDEV, WordPress, and tooling. The context holds `rootDir`, `settings`, `runCommand`, and `reporter`, plus what the tooling stage needs: the `prompt`, whether a terminal is attached, the installed Configra, and the running Node.js version. Starters follow Composer so `composer.lock` supplies their `Requires at least` header. Preflight adds registration facts used to recover a project whose DDEV configuration was removed. Stages run sequentially because each requires prior effects; a failure prevents later stages from running. Tooling runs last, so its failure leaves a working site, and the admin dashboard opens only after every stage succeeded.

## External effects

The shared runner requires `cwd`, passes arguments directly to `spawn` with `shell: false`, and provides stream, capture, JSON, or silent output. The JSON mode is for a command that prints one JSON document: it captures standard output without showing it, and shows standard error as it arrives, so the user sees npm and Composer progress but never the document. It returns stdout, stderr, exit code, and termination signal. `allowFailure` permits normal nonzero probe results; it never suppresses missing executables or termination signals.

WordPress status probes use DDEV's quiet raw-exec mode to retain WP-CLI diagnostics without DDEV's generic nonzero-exit wrapper. Only a silent exit code 1 means WordPress is not installed; other failures stop setup. Shell commands in DDEV hooks separately quote PHP expressions because those hooks run inside a container shell.

Generated project files, including starters, use exclusive creation, and starters are written only into an empty directory. JSON updates compare parsed content and serialize in the existing file's indentation, line endings, and byte-order mark, so formatting from the project's own Prettier survives. Configuration saves use a temporary file and rename; restart backups preserve the previous file. Composer and DDEV updates target owned settings while retaining unrelated configuration. These are local safeguards, not an external-operation rollback mechanism.

## Installation stages

The [Configra integration plan](../../plans/archive/configra-integration-plan.md) built the starter and Git stages, the tooling stage, and the checks below. The [v3 release plan](../../plans/generated/v3-release-plan.md) tests the tooling stage against Configra's release candidate and declares the dependency.

### Requirement checks

`devella install` checks the running Node.js version, 24.15 or later, before the Docker check and the wizard, so an unsupported Node.js fails before any question. `engines` alone only makes npm warn. Help, version, and debug output skip the check.

Preflight runs before any project write. It requires PHP 8.4 or later on the host, DDEV 1.24.0 or later, and, when Git setup or hooks are on, Git 2.0 or later. Composer runs with the host's PHP, and the `composer.json` Devella creates requires PHP 8.4, so an older PHP would otherwise fail in the Composer stage, after files were written. DDEV 1.24.0 is the first release with full PHP 8.4 support. The minimums live in `src/system/versions.js`.

When tooling is on and Configra is found, preflight also runs `configra --version --json` and rejects a document whose `version` isn't 1 or that lacks `minimums`. It then compares the detected versions with those minimums: Node.js and npm on every run, PHP and Composer when a custom theme or plugin gives Configra's PHP tools something to check, and Git when Git setup or hooks are on. Devella keeps no copy of Configra's minimums, so a later Configra that raises one fails here with a clear message, not in the tooling stage.

### Starters

`src/install/starters.js` writes `style.css`, `index.php`, and `functions.php` for a custom theme, so WordPress recognizes a classic theme, and `<slug>.php` for a custom plugin. The templates are in `src/install/templates/starters.js`. The stage writes only into an empty directory and creates each file exclusively. A directory that already holds files, such as a clone, is left alone, and a rerun never overwrites an edited starter.

Headers declare `Requires PHP: 8.4` and a `Requires at least` taken from the major and minor version of `roots/wordpress` in `composer.lock`, which is why starters follow Composer. The PHP uses the namespace or the function prefix the wizard collected, and the slug as the text domain.

### DDEV's PHP version

WordPress refuses to activate a plugin whose `Requires PHP` is newer than the running PHP. Devella creates a new DDEV configuration with `--php-version=8.4`. `ddev config` always writes `php_version`, so an existing value can't be told apart from the user's choice, and Devella never changes the `php_version` of an existing configuration. When that value is below 8.4, or missing, and a starter is written, the starter stage warns, and the WordPress stage doesn't activate the starter.

### Git

`findGitRoot` in `src/install/git.js` finds the nearest repository root by looking for a `.git` entry in the directory and then in each parent. It needs no `git` binary, so the wizard can use it before preflight has confirmed that Git is installed, and the wizard and the Git stage can't disagree.

- A project that is already a repository root isn't initialized again.
- A project inside a larger repository is never initialized. The parent repository stays in charge, and Git hooks can't be activated there.
- Otherwise the stage runs `git init` when the user asked for it.

In all three cases the stage then writes the site's `.gitignore`. It writes nothing when the user declined Git and no repository exists.

A standalone tooling scope makes a custom theme or plugin a project of its own, and the stage then runs `git init` in its directory, even when the site already has a repository or sits inside a larger one. A child that already has a `.git` entry isn't initialized again, and a symbolically linked one is left alone with a notice. `siteChildren` and `standaloneChildren` split the custom directories by the scope. The site's `.gitignore` reopens only the site children, so a standalone child stays ignored like third-party code, and the site's repository never sees the repository inside it. A custom directory that holds its own `.git` stays ignored whatever the scope says. Ignoring doesn't stop Git from tracking files it already holds, so when a repository that existed before the run holds the project, the stage asks it with `git ls-files` and says how to stop tracking the child's files. The stage returns whether the project is a repository root and which standalone children are, which the tooling stage needs for hooks.

A standalone scope needs the user's yes to the Git question. When the site can't be initialized, because it already is a repository root or sits inside a larger repository, the question is asked only when a custom directory could be standalone, and it then reads as a question about that repository.

Devella's `.gitignore` entries live in a block between `# Devella: site entries` and `# End of Devella's site entries`. The stage rewrites only that block, so the user's lines and their order survive, and lines another tool appends after the block stay. An entry the user already has elsewhere in the file is left out of the block, except a negation such as `!/wp-content/themes/<slug>/`, which only works after the rule it reopens.

The block ignores the WordPress core directory, `/vendor/`, uploads, the log directory, All-in-One WP Migration backups when that plugin is selected, every theme and plugin except the custom ones, `wp-config-ddev.php` and DDEV's own `wp-config.php`, which DDEV regenerates, Ray's `ray.php`, which holds the project's absolute path on this machine, and Devella's numbered backups. DDEV writes new security keys into its `wp-config.php` on every start, and the rest of the file comes from the hooks in `.ddev/config.yaml`, so a clone loses nothing. A project's own `wp-config.php`, without DDEV's `#ddev-generated` marker, stays tracked. The block has no entries for `.ddev`, because DDEV maintains `.ddev/.gitignore`.

`devella-config.json` is tracked, so collaborators can rerun with the same settings. That is why it never holds the administrator's username, password, or email.

### Activation

On a fresh WordPress install only, the WordPress stage activates the custom theme and plugin. Starters written in the run are activated unless DDEV's PHP is below 8.4. A directory that already held files is activated when WordPress lists a theme or plugin in it, and a refusal from WordPress is a warning, not a failed install. A collaborator's first run on a clone of the site's repository therefore ends with the site's own theme and plugin active.

A rerun keeps the active theme and plugins. The default theme, when selected, is installed as a fallback and activated only when no theme is active.

### Tooling

`src/install/tooling.js` sets up development tooling with Configra after WordPress is installed. `src/install/integrations/configra.js` finds Configra and runs it. The stage and its preflight checks are skipped when tooling is off or Configra isn't found.

**Finding and running Configra.** `findConfigra` resolves `@cassidydc/configra/package.json` and reads the `bin` entry. Configra's `exports` map resolves only its `package.json` and schemas, so nothing under its `dist/` is imported. The resolver is an injectable dependency of `runInstaller`, like `runCommand`. Each run is `process.execPath` with Configra's entry file and `--json`, through the shared runner's JSON mode. Devella reads the one document from standard output, rejects any `version` but 1, and treats output that isn't one JSON object as a tooling failure that shows standard error. Exit code 130 is an interruption.

**Targets and selections.** A target is a directory Configra runs in. The Site scope has one, the project root, with the `wordpress-site` preset and each custom theme and plugin as a package. A child that has its own `.git` entry or is a symbolic link is left out with a notice, because Configra rejects such a package. Child-local tooling is the same single target with `layout: "nested"` in its selections. Configra then gives each package the plugin or theme preset by its place under `wp-content/`, saves it under `overrides`, and reads each package's prefix and text domain from the same `wordpress.packages` entry as in the single layout, so Devella passes no `overrides`. In a standalone scope, each standalone child is a target of its own, with the `wordpress-theme` or `wordpress-plugin` preset, its `prefix` and `textDomain` under the path `.`, and no packages list. The site is then a target only when it keeps a site child or already has `.configra/config.json`. It runs first, so a child that becomes standalone leaves the site's saved selections before its own run. Configra writes nothing below a directory that holds `.git`, so the Git stage leaves a child that those selections still list without a repository, and tracked by the site. The tooling stage calls `finishMoves` once the site's `update` has succeeded, which initializes the child and rewrites the `.gitignore` block. When that `update` fails, stops at a conflict, or is left alone, the child stays in the site with a notice. A child that the selections list but the applied record doesn't is the user's package, so Devella refuses to move it.

**First run.** On a target's first run, Devella writes its selections to a temporary file outside the project and runs `init --cwd <target> --config <file> --json --install`. They hold only what Devella decides: the preset, the packages, each package's `prefix` and `textDomain` under `wordpress.packages`, and the `commitMessages` mode when hooks are on. `--install-hooks` is added when hooks are on and the target is a repository root.

**Reruns.** A target with `.configra/config.json` gets `update`, and that file is the only Configra file Devella reads. `tooling.applied` in `devella-config.json` records, for each target's project-relative path, the scope, the commit-message mode, and the children with their prefix and text domain that the last run applied. It's written after every run whose `apply` phase finished, even when an install failed afterwards, because Configra saves the selections in that phase. `mergeSelections` compares the settings with that record and changes only what Devella owns in the saved selections: it adds a child that is new since the record, removes one that left the settings, with its `overrides` entry when that holds nothing but the `project` Configra wrote, sets a prefix or text domain whose answer changed, sets the commit-message mode when that answer changed, and, when the scope answer changed, sets the `layout` to `nested` for child-local tooling and removes the field for every other scope. Without a record it only adds the nested layout it was asked for, and never takes one away. Everything else stays, including packages the user added through Configra, the `languages` and `tools` lists, and the conflict decisions Configra saved. When the merge changes nothing, the run is `update --cwd <target> --json --install` with no file. Otherwise the merged copy is passed with `--config`, in the saved file's indentation, line endings, and byte-order mark. Each target has its own record and its own saved selections, so everything here applies to a standalone child separately. The record is written only after a successful run, without a numbered backup, and it holds no arrays, so the project's Prettier and Devella lay `devella-config.json` out the same way. It survives a failed run and a restart of the wizard.

**Leaving child-local tooling.** Configra reports `PLAN_PACKAGE_TOOLING_REMOVED` for each child whose own tooling a run removed, and says to delete the files that stay there. For a child that stays in the site, Devella adds that its installed `vendor/` is no longer ignored. For a child that became standalone, Devella says to keep those files, because the new tooling uses them. Configra also takes its fields out of the child's `composer.json`, and when that leaves an empty object, Devella deletes the file before the child's own first run, because Configra formats a new file for the project but fills an empty one with two-space indentation.

**Reading a result.** Every diagnostic is printed with its severity, message, and path, because with `--json` they arrive only in the document. Three groups are left out: the `SELECTION_TOOL_NOTHING_TO_CHECK` warnings of a site whose selections hold no packages, which one line of Devella's own replaces, the three errors that conflict handling acts on, whose messages name Configra flags, and `INSTALL_FAILED`, whose message names a Configra command. `classifyResult` reads the outcome from the document's fields and matches diagnostics only by `code`: a newer state, a decision Configra no longer accepts, undecided conflicts, a failed `install` phase with its package manager, nested child, and explanation, a failed `activate-hooks` phase, a `HOOKS_` error with no finished phase, which is how Configra reports hooks it can't activate before it writes anything, success, or any other failure.

**Conflicts.** Devella never passes `--on-conflict`, so a run with undecided conflicts stops before writing. The stage asks about each one through the injected prompt, offering only the actions in its `options`, which keep the project's content or apply Configra's change. That change can be a deletion, so the choice says that it may overwrite or delete the file or field without a backup. The stage then runs the same command again with the same selections file and one `--decision <id>=<action>` argument for each answer. A kept competing configuration, such as the project's own Prettier config, ends the run with `PLAN_RETAINED_CONFIG_INCOMPATIBLE`, which is a tooling failure. A decision Configra no longer accepts, or a new conflict in the second result, means the project changed in between, so the stage plans again once and fails the second time. Stopping at a prompt, or running without a terminal, is a tooling failure that says to rerun `devella install` in a terminal. Devella prints no Configra command, because the selections file is gone by then.

**Left alone.** The stage skips a target with a notice, without failing, when its saved config uses another preset or a `version` other than 1, and when Configra reports `STATE_VERSION_NEWER`. For that one the notice is Configra's message, which names its release and how to run it, followed by what Devella did, and the diagnostic isn't printed as an error. A saved config that isn't a JSON object is a tooling failure, and Configra isn't run.

**Failures.** A `ToolingError` has a `kind`: `conflicts`, `dependencies`, `hooks`, or `failed`. The installer prints it after the WordPress success, followed by the site's address and `ddev launch`, skips the final message and the dashboard, and marks the error as reported, so `runCli` returns 1 without printing it again. Retrying is an ordinary rerun. Configra writes `composer.json` before it installs, so a failed Composer install leaves `composer.lock` out of date, and the rerun's `composer install` exits with 4. The Composer stage warns and continues past that exit code only when tooling is on, Configra is found, `.configra/config.json` exists, and WordPress core is in place. The tooling stage's `update --install` then adds the tools to the lock.

**Formatting pass.** Configra's site preset checks the root JSON and YAML files with the WordPress Prettier config. After every successful run at the site root, and after the applied record is written, the stage formats `composer.json`, `devella-config.json`, and `wp-cli.yml` with the Prettier in the target's `node_modules`, run with `process.execPath`. It skips the pass without a warning when Prettier isn't in Configra's saved tool list or isn't installed, and warns when Prettier runs and fails.

## Validation

`npm test` runs the Node test suite without Docker. The suite covers parsing and dispatch, cancellation, import safety, settings validation and persistence, path containment, generated content, YAML preservation, subprocess modes, installation ordering, failure propagation, reruns, and the tooling stage.

No unit test runs Configra. A fake runner answers each Configra run with a document from `tests/fixtures/configra/`, which `scripts/capture-fixtures.js` recorded from real runs of a packed Configra. `source.json` there names the Configra commit and the command behind each document. The directory also holds a copy of Configra's published schemas from the same commit. The tests validate every captured document, and every selections file Devella generates, against them with the small validator in `tests/fixtures/schema.js`, which implements only the keywords those schemas use and refuses a schema with any other.

`npm run test:package` verifies the actual npm tarball with runtime dependencies installed in a temporary consumer directory. CI runs tests, strict script linting, Markdown linting, formatting checks, and package checks on Node 24.15.0 and the latest Node release.

`scripts/test-install.js` (`npm run test:install`) drives `runCli` with real subprocesses and scripted wizard answers in a throwaway project, checks the fresh install and a rerun, and always deletes its DDEV project and directory. `scripts/test-vm.js` (`npm run test:vm`) clones macOS and Ubuntu Tart base images under names starting with `devella-test-`, copies the working tree in through a read-only share, runs the unit, package, and (on Ubuntu) full-install tests, and deletes only the clones it created.

Configra isn't a dependency yet, so the tests that need it get it through `npm run test:vm -- --configra <path>`. A directory is Configra's checkout: the script only reads it, archives the committed files at its `HEAD`, or at the commit that `--configra-commit <commit>` names, with `git archive`, and each guest builds and packs them, so nothing is built on the Mac or changed in that checkout. A file is a packed Configra tarball, which each guest installs unchanged, and the script prints its version and SHA-256. Either way the guest installs the tarball beside the packed Devella in a consumer project, named in `DEVELLA_TEST_CONSUMER`, and checks that Devella's package finds Configra's CLI and reads its version document. `--keep-configra-tarball <file>` saves a tarball that a guest built, and `--only <tasks>` narrows a run to some of its tasks.

Two layers test the tooling stage against a real Configra:

- **The contract test,** `scripts/test-contract.js`, runs in both VMs without Docker. Each case builds the site `devella install` creates, with a stub for DDEV's `wp-config.php`, and calls the installed package's own tooling stage. The cases cover every scope with the starters in both naming styles, conflicts settled through Devella's prompts, failed npm and Composer installs with their reruns, and the moves between scopes. Each fresh setup must pass the generated `lint` and `format:check` in every directory that has them, take a first commit through the hooks, reject a bad commit message and a bad staged file, and stay unchanged on a rerun. `--cases <names>` narrows the run.
- **The full installs** run in the Ubuntu VM through `scripts/test-install.js --scope <scope>`, once for each of the Site scope, standalone projects, and child-local tooling, and again with `--fail composer` or `--fail npm`, which keeps that package manager from its packages during Configra's first run. WordPress must still be installed, and the rerun must finish the tooling.

Each guest gets Node.js 24.15.0, the latest PHP, Composer, and Git. PHP comes from the `ondrej/php` source on Ubuntu, whose own packages stop at 8.3, and from Homebrew on macOS. The Ubuntu guest also gets Docker and DDEV, because a macOS guest can't run Docker, and an `xdg-open` stub that records the URL `ddev launch` opens. The script runs the macOS guest and then the Ubuntu guest, because both at once exceed the development Mac's memory. Before cloning, it checks Apple's limit of two running macOS guests. Each guest's log goes to `.cache/test-vm/<os>.log`.

Live DDEV installation also depends on the host's Docker provider, Composer/PHP platform, DDEV version, and network access. Simulated integration tests do not replace a live smoke install when those tools are available.
