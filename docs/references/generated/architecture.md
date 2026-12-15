# Architecture

The project uses native JavaScript ESM with no compilation step. The package exposes the `devella` executable. Its import-safe main module supports internal testing; its functions are not a versioned public library API.

## Module ownership

| Location                   | Responsibility                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `bin/devella.js`           | Read process arguments and the project directory, await the CLI, and set the process exit code.                           |
| `src/cli`                  | Parse aliases, choose an action, drive the wizard, and render terminal output. Command metadata does not import handlers. |
| `src/config`               | Define fields, validate answers and saved values, normalize execution settings, and persist configuration.                |
| `src/install`              | Run the ordered installation stages and implement project, Composer, starter, Git, DDEV, and WordPress behavior.          |
| `src/install/templates`    | Render generated files from explicit inputs, with appropriate PHP, JSON, and YAML serialization.                          |
| `src/system`               | Run external processes, resolve project paths with symlink checks, compare versions, and read and write JSON files.       |
| `tests`                    | Exercise contracts with temporary projects, fixture YAML, real harmless subprocesses, and simulated installer commands.   |
| `scripts/check-package.js` | Install an actual package tarball outside the checkout and verify its executable and runtime imports.                     |
| `scripts/test-install.js`  | Run `devella install` end to end with Docker and DDEV in a throwaway project, and remove it afterwards.                   |
| `scripts/test-vm.js`       | Run the tests that install packages in fresh macOS and Ubuntu Tart VMs, and delete the VMs afterwards.                    |

Use direct imports. Configuration metadata does not import terminal components or executable handlers. Installation stages receive their state rather than importing a singleton. Informational CLI actions do not load installation handlers or Enquirer.

## Data and control flow

`runCli(argv, dependencies)` parses an explicit argument array, validates it, and returns an exit code. The executable wrapper is the only place that reads `process.argv` and sets `process.exitCode`.

The installer looks up the facts that decide which questions apply, the nearest Git root through a `.git` search and whether Configra can be found, and passes them to the schema as its environment, so the schema itself reads no environment state. A field marked `hidden` belongs to a stage that doesn't act on it yet and is never asked or executed. The wizard clones reusable saved settings, validates known enabled fields, and returns new raw settings. Unknown and deferred values remain in this raw representation for persistence. Passwords are always recollected. Enquirer cancellation is translated to `CancelledError`; helpers never terminate the process.

`normalizeSettings` projects raw settings into a fresh execution object containing only enabled, known, valid fields. It converts paths to project-relative paths, normalizes environment/development modes, and resolves debug dependencies. This object is never saved over the original representation.

The installer passes `{ rootDir, settings, runCommand, reporter }` to its stages, in this order: preflight, project files, Composer, starters, Git, DDEV, and WordPress. Starters follow Composer so `composer.lock` supplies their `Requires at least` header. Preflight adds registration facts used to recover a project whose DDEV configuration was removed. Stages run sequentially because each requires prior effects; a failure prevents later stages from running.

## External effects

The shared runner requires `cwd`, passes arguments directly to `spawn` with `shell: false`, and provides stream, capture, or silent output. It returns stdout, stderr, exit code, and termination signal. `allowFailure` permits normal nonzero probe results; it never suppresses missing executables or termination signals.

WordPress status probes use DDEV's quiet raw-exec mode to retain WP-CLI diagnostics without DDEV's generic nonzero-exit wrapper. Only a silent exit code 1 means WordPress is not installed; other failures stop setup. Shell commands in DDEV hooks separately quote PHP expressions because those hooks run inside a container shell.

Generated project files, including starters, use exclusive creation, and starters are written only into an empty directory. JSON updates compare parsed content and serialize in the existing file's indentation, line endings, and byte-order mark, so formatting from the project's own Prettier survives. Configuration saves use a temporary file and rename; restart backups preserve the previous file. Composer and DDEV updates target owned settings while retaining unrelated configuration. These are local safeguards, not an external-operation rollback mechanism.

## Installation stages

The [Configra integration plan](../../plans/generated/configra-integration-plan.md) built the starter and Git stages and the checks below in its first four stages. Its remaining stages add the tooling stage.

### Requirement checks

`devella install` checks the running Node.js version, 24.15 or later, before the Docker check and the wizard, so an unsupported Node.js fails before any question. `engines` alone only makes npm warn. Help, version, and debug output skip the check.

Preflight runs before any project write. It requires PHP 8.4 or later on the host, DDEV 1.24.0 or later, and, when Git setup or hooks are on, Git 2.0 or later. Composer runs with the host's PHP, and the `composer.json` Devella creates requires PHP 8.4, so an older PHP would otherwise fail in the Composer stage, after files were written. DDEV 1.24.0 is the first release with full PHP 8.4 support. The minimums live in `src/system/versions.js`.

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

Devella's `.gitignore` entries live in a block between `# Devella: site entries` and `# End of Devella's site entries`. The stage rewrites only that block, so the user's lines and their order survive, and lines another tool appends after the block stay. An entry the user already has elsewhere in the file is left out of the block, except a negation such as `!/wp-content/themes/<slug>/`, which only works after the rule it reopens.

The block ignores the WordPress core directory, `/vendor/`, uploads, the log directory, All-in-One WP Migration backups when that plugin is selected, every theme and plugin except the custom ones, `wp-config-ddev.php`, which DDEV regenerates, Ray's `ray.php`, which holds the project's absolute path on this machine, and Devella's numbered backups. It has no entries for `.ddev`, because DDEV maintains `.ddev/.gitignore`.

`devella-config.json` is tracked, so collaborators can rerun with the same settings. That is why it never holds the administrator's username, password, or email.

### Activation

On a fresh WordPress install only, the WordPress stage activates the custom theme and plugin. Starters written in the run are activated unless DDEV's PHP is below 8.4. A directory that already held files is activated when WordPress lists a theme or plugin in it, and a refusal from WordPress is a warning, not a failed install. A collaborator's first run on a clone of the site's repository therefore ends with the site's own theme and plugin active.

A rerun keeps the active theme and plugins. The default theme, when selected, is installed as a fallback and activated only when no theme is active.

## Validation

`npm test` runs the Node test suite without Docker. The suite covers parsing and dispatch, cancellation, import safety, settings validation and persistence, path containment, generated content, YAML preservation, subprocess modes, installation ordering, failure propagation, and reruns.

`npm run test:package` verifies the actual npm tarball with runtime dependencies installed in a temporary consumer directory. CI runs tests, strict script linting, Markdown linting, formatting checks, and package checks on Node 24.15.0 and the latest Node release.

`scripts/test-install.js` (`npm run test:install`) drives `runCli` with real subprocesses and scripted wizard answers in a throwaway project, checks the fresh install and a rerun, and always deletes its DDEV project and directory. `scripts/test-vm.js` (`npm run test:vm`) clones macOS and Ubuntu Tart base images under names starting with `devella-test-`, copies the working tree in through a read-only share, runs the unit, package, and (on Ubuntu) full-install tests, and deletes only the clones it created.

Configra isn't a dependency yet, so the tests that need it get it through `npm run test:vm -- --configra <path>`. A directory is Configra's checkout: the script only reads it, archives the committed files at its `HEAD`, or at the commit that `--configra-commit <commit>` names, with `git archive`, and each guest builds and packs them, so nothing is built on the Mac or changed in that checkout. A file is a packed Configra tarball, which each guest installs unchanged, and the script prints its version and SHA-256. Either way the guest installs the tarball beside the packed Devella in a consumer project, named in `DEVELLA_TEST_CONSUMER`, and checks that Devella's package finds Configra's CLI and reads its version document. `--keep-configra-tarball <file>` saves a tarball that a guest built, and `--only <tasks>` narrows a run to some of its tasks.

Each guest gets Node.js 24.15.0, the latest PHP, Composer, and Git. PHP comes from the `ondrej/php` source on Ubuntu, whose own packages stop at 8.3, and from Homebrew on macOS. The Ubuntu guest also gets Docker and DDEV, because a macOS guest can't run Docker, and an `xdg-open` stub that records the URL `ddev launch` opens. The script runs the macOS guest and then the Ubuntu guest, because both at once exceed the development Mac's memory. Before cloning, it checks Apple's limit of two running macOS guests. Each guest's log goes to `.cache/test-vm/<os>.log`.

Live DDEV installation also depends on the host's Docker provider, Composer/PHP platform, DDEV version, and network access. Simulated integration tests do not replace a live smoke install when those tools are available.
