# Devella Configra integration plan

This is the working plan for integrating Configra into `devella install`. It continues the v3 refactor, whose first part, the [CLI restructure](../archive/cli-restructure.md), is complete. Work through it under its [execution rules](#execution-rules), and record each decision under [Decisions](#decisions) in the commit that makes it.

**Status:** Stages 1–4 are done. Configra has passed its milestones J, K, and L at its commit `956a780`, so stage 5 can start when the owner says to. Delivery stages 1–4 don't use Configra. Stages 5 and 6 are built against a packed Configra at or after its milestone J, run only inside the VM script, without declaring it in `package.json`. Configra's launch gates at milestone L passed on 2026-12-07 without Devella's tarball tests, because Devella's VM script doesn't take a Configra tarball yet, so stage 6 is now the first run of those tests against Configra 0.1.0. A contract problem it finds after Configra publishes needs another Configra release. Stage 7 adds the dependency and releases after Configra 0.1.0 is on npm.

## Summary

Add development tooling to `devella install`. Devella provisions the DDEV site, the selected theme and plugin starters, and their Git repositories. Configra generates editable tooling configuration, declares and installs development dependencies, and activates Git hooks when requested.

Add `@cassidydc/configra` as a runtime dependency pinned to the tilde range `~0.1.0`. Configra commits to shipping breaking changes to its flags, JSON output, config schema, diagnostic codes, and exit codes only in minor releases during 0.x, so a patch release is always safe to pick up. Declare it only after Configra 0.1.0 is published: `npm ci` and `npm run test:package` install from the registry and would fail on an unpublished package. Call Configra through its CLI and versioned JSON interface so the same setup can run from Devella or directly from Configra.

## Terminology

- **Target:** the directory a Configra run works in, passed as `--cwd`. It's the site's project root, or a standalone child's directory.
- **Child:** a custom theme or plugin directory created by Devella inside `wp-content`.
- **Standalone child:** a child with its own Git repository. It still lives inside the site; only its repository and tooling are independent of the site root. Configra's `wordpress-plugin` and `wordpress-theme` presets give it PHPStan with the WordPress stubs only. They don't scan the site's other plugins and themes, because a standalone repository's CI doesn't have them, so a standalone child can't see sibling code in analysis.
- **Site child:** a child tracked by the site repository and checked by the site's tooling. With Configra 0.1.0, the site's root tooling checks it as a selected package. Its PHPStan setup scans the site's other plugins and themes for symbols and reports findings only in the selected packages. The scan reads `.configra/phpstan-scan.php`, which lists whichever content directories exist when PHPStan runs, so adding or removing a child doesn't make the generated files drift. Once Configra ships the `nested` layout, a site child can instead get its own child-local tooling, which scans its siblings the same way.

## Installation order

The tooling integration extends the installer sequence to:

Docker check → wizard → confirm → save settings → preflight → files and Composer → starters → Git → DDEV → WordPress → tooling → completion messages → admin dashboard.

Starters follow Composer so `composer.lock` can supply the WordPress version for their headers.

## Target structure

New and changed paths, on top of the [CLI restructure's structure](../archive/cli-restructure.md#resulting-structure):

```text
src/
  cli/
    wizard.js                 # Git lookup and Configra availability as inputs
  config/
    settings.js               # git and tooling sections; tooling.applied is never prompted for
    store.js                  # Formatting-preserving writes; no admin username or email
  install/
    run.js                    # Starters, Git, and tooling stages; dashboard opens last
    starters.js               # New: theme and plugin starters
    git.js                    # New: repositories, .gitignore, and the shared .git lookup
    tooling.js                # New: selections, merge, Configra runs, replay, and reporting
    preflight.js              # Node, DDEV, Git, npm, PHP, Composer, and Configra checks
    integrations/
      composer.js             # Formatting-preserving merge; exit 4 message
      ddev.js                 # --php-version=8.4 for new configurations
      wordpress.js            # Starter activation on a fresh install
    templates/                # Starter theme and plugin files
  system/
    process.js                # JSON capture mode and inherit mode
scripts/
  test-vm.js                  # New: npm run test:vm
  test-install.js             # New: npm run test:install
  capture-fixtures.js         # New: records Configra responses from the packed CLI, inside the VM script only
tests/
  fixtures/configra/          # Captured responses and schema copies, with their Configra commit
  install/                    # Starter, Git, tooling, and runner tests
```

## Starter files

Configra creates the manifests it needs, so starter files are not a Configra prerequisite. Devella generates them so new themes and plugins load and declare their requirements.

- Add a `src/install/starters.js` stage that writes starter files from `src/install/templates/`: `style.css`, `index.php`, and `functions.php` for themes, so WordPress recognizes a classic theme, and a main plugin file for plugins.
- Include `Requires PHP` and `Requires at least` in each theme and plugin header. Configra reads them to set the PHP and WordPress targets of the generated checks. It reads them only while its saved selections leave `php.targetVersion` and `wordpress.minimumVersion` unset, so after `init` the saved values stay fixed.
  - `Requires PHP` is `8.4`.
  - WordPress refuses to activate a plugin whose `Requires PHP` is newer than the running PHP, and flags such themes. When Devella creates the DDEV configuration, it passes `--php-version=8.4` to `ddev config`. `ddev config` always writes `php_version` into the file, so an existing value can't be told apart from a user's choice: never change the `php_version` of an existing configuration. When it's below 8.4 and Devella creates a starter, warn that the starter won't activate until the user raises `php_version` or lowers the header's `Requires PHP`. For the second option, also say to change `php.targetVersion` in `.configra/config.json` and rerun, because Configra's saved target doesn't follow the header.
  - `Requires at least` is the major and minor version of `roots/wordpress` in `composer.lock`, such as `6.8`.
- Write a child `package.json` or `composer.json` only when Devella adds something to it, such as build scripts.
- Use the collected namespace or function prefix answers in generated PHP. Configra writes the prefix unchanged into the WordPress coding standard's `prefixes` setting, and it's unverified that the standard accepts both of Devella's forms as written: a function prefix that ends with an underscore, such as `my_plugin_`, and a namespace, such as `CassidyDC\MyPlugin`. Test both, and normalize a form in the mapping if its check fails, for example by dropping the trailing underscore. Pass the same value to Configra as the package's `prefix`, and the slug as its `textDomain`, under `wordpress.packages[<path>]` in the selections, so PHPCS checks the prefix Devella generated instead of one Configra guesses from the directory name.
- Write starters only into a directory Devella creates in this run or one that is empty. Leave a directory that already holds files untouched, such as a cloned theme, and say that no starter files were added. Within a new directory, create files exclusively, like other generated files.
- Activate the starter theme and plugin in the WordPress stage when this run installs WordPress, the way default-content cleanup runs today. Never activate them on a rerun, where the active theme and plugins are kept. Activate only starters Devella wrote, not a directory it left untouched, and skip activation with the warning above when the DDEV PHP version is below 8.4. The default theme, when selected, is still installed as a fallback. It's activated as today only when no starter theme is activated.
- Update the wizard hint for the custom theme and plugin questions, which currently says "Creates the directory only; starter files are not included."

## Git setup

- Add a `src/install/git.js` stage that runs `git init` at each repository root: the project root for a site repository, and each standalone child. A standalone child gets its own repository even when the site already has one.
- Write a `.gitignore` per repository. Configra adds its own tool entries and skips a line that's already there. Devella owns the site-level entries:
  - The configured WordPress core directory and `/vendor/`, which Composer creates even without tooling.
  - `wp-content/uploads`, the log directory, and `wp-content/ai1wm-backups` when that plugin is selected.
  - Third-party themes and plugins.
  - `wp-config-ddev.php`, which DDEV regenerates, and Devella's numbered backups, `devella-config_*.bak`.
  - Each standalone child's directory, so the site repository doesn't treat it as an embedded repository.
- In an existing `.gitignore`, append only the missing lines, and never remove or reorder the user's lines. Write the third-party rule so it ignores everything under `wp-content/themes` and `wp-content/plugins` except the site children, and update Devella's own lines when a child is added or becomes standalone.
- Track `devella-config.json`, so collaborators can rerun with the same settings. Because it's committed, save it without the WordPress administrator's username and email, as the password is already left out. `src/config/store.js` drops `wordpress.adminUsername` and `wordpress.adminEmail` on every save, including from a file saved before this change, and the wizard asks for both again on each run, like the password.
- Don't add entries for `.ddev`. DDEV maintains its own `.ddev/.gitignore`.
- Skip initialization when the target is already the root of a repository. Find the nearest Git root by looking for a `.git` entry in the target and then in each parent directory, which is the test Configra uses, and compare it with the target exactly. Sitting inside a repository isn't enough.
- When the project root sits inside a larger repository without being its root, don't initialize a repository for the site. The parent repository stays in charge, and Devella still writes the site's `.gitignore` at the project root. Say that hooks can't be activated there, because Configra needs the project to be the Git root, and skip the hooks question. Skip the Git question too, unless a standalone child needs its own repository.

## Wizard settings

Add a `git` section and a `tooling` section to the saved configuration. Ask these questions after the theme and plugin questions, in this order:

| Setting                  | Question                                           | Default | Shown when                                         |
| ------------------------ | -------------------------------------------------- | ------- | -------------------------------------------------- |
| `git.enabled`            | Initialize Git repositories?                       | Yes     | A target can be initialized                        |
| `tooling.enabled`        | Set up development tooling with Configra?          | Yes     | Configra can be found                              |
| `tooling.scope`          | Where should tooling be configured?                | Site    | Tooling enabled and more than one choice applies   |
| `tooling.hooks`          | Activate Git hooks for linting and formatting?     | Yes     | Tooling enabled and each target will be a Git root |
| `tooling.commitMessages` | How should the commit-message hook check subjects? | Plain   | Hooks on                                           |

Tooling is offered for a site without children too; it then covers Git hooks, commit-message checks, and formatting of the site's root files.

Scope choices depend on which custom theme and plugin directories the user chose to create, and on what the bundled Configra version supports:

- **Site:** the default. Site children are checked by the site's root tooling.
- **Site with child-local tooling:** a separate choice once Configra ships the `nested` layout. Site stays the default.
- **Standalone theme, standalone plugin, or both:** once Configra ships the plugin and theme presets.

The hint for the scope question explains the trade-off: site tooling's PHPStan sees sibling plugins and themes, while standalone tooling sees only the WordPress stubs. Until the presets ship, Site is the only choice and the scope question is skipped.

Hooks need each target to be the root of a Git repository. That is true when Devella initializes it, and also when the user declines initialization but the target is already a repository root. It is not true for a site inside a larger repository, which Devella doesn't initialize.

The Git and hooks questions depend on the Git layout, but the settings schema stays plain metadata that reads no environment state, and the wizard runs before preflight confirms that `git` is installed. Give the wizard a Git lookup as an input, the way `rootDir` is passed today. It uses the same `.git` search as the Git stage, which needs no `git` binary, so the wizard and the stage can't disagree.

Activating hooks also turns on Configra's commit-message check, so the wizard asks how it should behave and passes the answer as `commitMessages` in the selections:

- **Plain:** the default. A sentence-style subject of at most 72 characters, with no type prefix such as `feat:` and no trailing period.
- **Conventional:** a Conventional Commits subject.
- **Off:** no commit-message check.

When hooks are off, the question is skipped and Devella passes no `commitMessages` value, which leaves Configra's default: `plain` while `lefthook` is in the tool list, and `off` otherwise.

Validate these fields on continue like other known fields. The previously hidden `devConfig` keys for Git, toolsets, and VS Code are not migrated. The Node CLI has never been released, so no saved configuration holds them. Like other unknown keys, they are kept on save and ignored.

Add the settings in delivery stage 2 with their prompts hidden, following Part 1's rule to hide prompts the installer doesn't act on yet. Stage 4 turns on the Git question, and stage 5 turns on the tooling questions.

Show the tooling questions only when Devella can find Configra. Give the wizard that fact as an input, like the Git lookup. Until stage 7 declares the dependency, Configra is found only inside the VM script, which installs a packed Configra beside Devella, so a default install on the branch still works without it. After stage 7 it's always found. When it isn't found, skip the tooling stage and its preflight checks.

Changing a setting on rerun:

- Turning tooling off skips the tooling stage. Existing tooling files stay in place.
- Changing the scope sets up the new target. When a child moves from Site to standalone, Devella removes it from the site's Configra selections through the merged `update` described under [Merging Devella's changes](#merging-devellas-changes), because Devella owns the package entries it created. The removal is required: Configra rejects a selected package that is its own Git repository with `SELECTION_PACKAGE_OUTSIDE_PROJECT`, so the site's `update` would otherwise fail. The rest of the old target's Configra setup stays in place, with a warning. Moving or removing it is not supported in the first version.

## Configuration scope

Keep the existing project type and custom directory questions for selecting what Devella scaffolds. The tooling scope selects where Configra runs.

| Devella scope                          | Configra runs | Target                      | Configra project and layout                                                     | Available from                    |
| -------------------------------------- | ------------- | --------------------------- | ------------------------------------------------------------------------------- | --------------------------------- |
| Site without children                  | 1             | Devella project root        | `wordpress-site`, default layout, with no packages                              | Configra 0.1.0                    |
| Site with a theme, a plugin, or both   | 1             | Devella project root        | `wordpress-site`, default layout, with each child listed in `packages`          | Configra 0.1.0                    |
| Site with child-local tooling          | 1             | Devella project root        | `wordpress-site` with `layout: nested` and the selected child presets and paths | Configra nested layout            |
| Standalone plugin                      | 1             | `wp-content/plugins/<slug>` | `wordpress-plugin`                                                              | Configra plugin and theme presets |
| Standalone theme                       | 1             | `wp-content/themes/<slug>`  | `wordpress-theme`                                                               | Configra plugin and theme presets |
| Standalone theme and standalone plugin | 2             | Each child directory        | `wordpress-theme` and `wordpress-plugin`                                        | Configra plugin and theme presets |

Derive child paths from Devella's validated slugs.

Configra rejects a site package that is its own Git repository, with `SELECTION_PACKAGE_OUTSIDE_PROJECT`, and one that is a symbolic link, such as a repository linked into `wp-content/plugins/`, with `SELECTION_PACKAGE_SYMLINK`, because it doesn't follow links out of the project. Before running Site scope, check each child for a `.git` entry and whether its directory is a symbolic link. Leave such a child out of the site's tooling, with a notice that explains why and says to run Configra in that repository, and continue with the rest. If that leaves no children, use the configuration for a site without children. Once the presets ship, the notice for a child with its own repository also suggests the standalone scope.

The table doesn't cover a mixed setup, such as a standalone theme beside a plugin that stays a site child. Define it when the presets ship. It needs one site run without the standalone child and one run for that child.

For a site without children, pass no `languages` or tool override. Configra keeps the PHP tools in its saved list, leaves them out of the generated setup while no package gives them anything to check, and reports a `SELECTION_TOOL_NOTHING_TO_CHECK` warning for each one. They switch back on when a package is added. Treat those warnings as expected for a site without children, and leave them out of Devella's output.

The `wordpress-site` preset already leaves the root PHP files, the configured core directory (default `wordpress/`), uploads, logs, and third-party themes and plugins out of every check, so Devella passes no exclusions. When packages are selected, its PHP, ESLint, Stylelint, and markdownlint checks and hooks cover only those packages. With no packages, ESLint, Stylelint, and markdownlint check the root files instead, and only the PHP tools have nothing to check. Prettier's check and its pre-commit hook also cover the root files that match `*.{js,mjs,cjs,ts,mts,cts,json,md,yml,yaml}`.

Devella always passes `project: wordpress-site` in the selections, so Configra's own site detection, which looks for a root `wp-config.php`, isn't involved. Configra uses it only to suggest a preset when none is given.

## File ownership

Devella and Configra both write some project files. Each tool edits only the keys it owns and merges without removing others.

| File                                  | Devella owns                                                                               | Configra owns                                                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Root `composer.json`                  | `roots/wordpress`, installer paths, the `roots/wordpress-core-installer` plugin permission | The fields it tracks: tool packages in `require-dev`, tool scripts, the `dealerdirect/phpcodesniffer-composer-installer` permission |
| Root `package.json`                   | Nothing; Configra creates it                                                               | The fields it tracks, including `engines.node`, tool packages, and scripts                                                          |
| Child manifests                       | The files Devella creates, such as name, version, and build scripts                        | The tool packages and scripts it adds, tracked field by field                                                                       |
| `.gitignore`                          | The site entries listed under [Git setup](#git-setup)                                      | Its own tool lines, including `*.configra-tmp` for the temporary files a killed run leaves                                          |
| `.gitattributes`                      | None                                                                                       | One line-ending rule, `* text=auto eol=lf`                                                                                          |
| `.configra/`                          | None                                                                                       | Every file; Configra rewrites them when selections change                                                                           |
| Tool entry files (`eslint.config.js`) | The project owns them after Configra creates them once to load its `.configra/` file       | Only the first creation                                                                                                             |
| `.vscode/`                            | None                                                                                       | Settings and recommendations, once Configra's VS Code option ships                                                                  |

When Configra adds or changes its Composer tools, it runs `composer update <its packages> --with-dependencies --minimal-changes`, which leaves the WordPress core lock alone. On other runs it installs from the lock or skips Composer, as [Installing](#installing) describes. Configra adds its own `allow-plugins` entry. Devella's Composer merge already keeps entries it doesn't own, so a rerun preserves it.

Configra's `wordpress-site` preset formats the root JSON and YAML files with the WordPress Prettier config, which uses tabs. That includes `composer.json`, `devella-config.json`, and `wp-cli.yml`. Devella currently rewrites `composer.json` whenever its two-space output differs from the file's text, so it and the pre-commit hook would keep reformatting each other. When Devella updates a JSON file it owns, compare the parsed content instead of the text, write only when the content changes, and keep the file's existing indentation and line endings. This covers the Composer merge and `src/config/store.js`, which writes `devella-config.json` through a temporary file and a rename. Composer already preserves a file's indentation.

A fresh site would also fail its own checks. Configra's pre-commit hook runs `prettier --check` on those root files, and Devella writes them with two-space indentation. After the first successful tooling run for a target, format the root files Devella writes, `composer.json`, `devella-config.json`, and `wp-cli.yml`, with the project's own Prettier, so they match whatever formatting the project uses. Resolve Prettier's entry from the target's `node_modules/prettier/package.json` and run it with `process.execPath` and `--write` on those files, the way Devella runs Configra. The shared runner never uses a shell, so `npx` wouldn't work on Windows. Run it after the `tooling.applied` record is written, so that write is formatted too. Skip the pass without a warning when `prettier` isn't in Configra's saved tool list or isn't installed in the target. Warn and continue only when Prettier runs and fails.

## Installer integration

1. Add a `src/install/tooling.js` stage after WordPress setup and before the completion messages. Running after WordPress means a tooling failure never blocks a working site.
2. Move opening the WordPress admin dashboard (`ddev launch wp-admin/`) from the WordPress stage to the end of the installer, after tooling and the completion messages. When tooling fails, don't open it.
3. Resolve Configra's installed entry through `@cassidydc/configra/package.json` and its `bin` field. Invoke it with `process.execPath` and the shared subprocess runner. Configra's `exports` map resolves only `package.json` and the three schema subpaths, so never import a file under `@cassidydc/configra/dist/`, which fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`. Make the resolver an injectable dependency of the tooling stage, like `runCommand`, so unit tests can replace it and the VM script can point it at a packed Configra before publication. Never link Configra into the development Mac's checkout: that would make real Configra runs happen on the Mac, which the [execution rules](#execution-rules) keep in the VMs. The runner needs two things it doesn't do today, because it pipes the child's stdout and stderr in every mode:
   - For `--json` runs, capture stdout without echoing it, and stream stderr live, so the user sees npm and Composer progress but never the JSON document.
   - Add an `inherit` mode that hands stdin, stdout, and stderr straight to the child. Only the conflict replay uses it. Configra prompts only when both its stdin and its stdout are terminals, so through a piped stdout it would skip the prompts and exit with 2 again. Ctrl+C then reaches both processes, and Devella registers no handler of its own, so it would stop before reading the child's exit code. While an `inherit` run is in progress, Devella ignores the interrupt itself and lets the child decide, then removes that handler when the child exits.
4. On the first run for a target, write the selections to a temporary JSON file in the system temp directory, pass `init --cwd <target> --config <file> --json --install`, and delete the file afterwards. The file is a Configra config document: it carries the config schema `version`, currently `1`, the `project`, and only fields from Configra's published config schema, `@cassidydc/configra/schemas/config.v1.json`. It leaves out `$schema`, which Configra writes itself and which keeps pointing at the file's path on unpkg, `dist/schemas/config.v1.json`. It never contains the administrator password. After `init`, Configra's saved `.configra/config.json` is the source of truth for tooling selections.
5. Read the result of each `--json` run:
   - Read the one JSON document from stdout. stderr carries only npm and Composer progress.
   - Check the response's `version` field, currently `1`, and fail clearly on any other value. Treat stdout that doesn't parse as one JSON document as a tooling failure, and show stderr. An unexpected failure inside Configra still prints one document, with an `INTERNAL_ERROR` diagnostic and exit code 1, which is an ordinary tooling failure.
   - Match diagnostics by their `code`, never by their message, and never match the wording of a conflict or change reason. Configra's README lists every code, and only the codes are part of its contract.
   - Print each diagnostic's severity, message, and path after every run, whatever the outcome. With `--json`, Configra's warnings and errors arrive only in the response's `diagnostics` list. The exception is the expected `SELECTION_TOOL_NOTHING_TO_CHECK` warnings for a site without children.
   - Classify the outcome from the document's fields: `status` and `conflicts` for configuration conflicts, and `phases` for the rest. A failed `install` phase names its `manager`, `npm` or `composer`, and a failed `activate-hooks` phase is a hook failure.
   - Check the diagnostics for `STATE_VERSION_NEWER` before reading the exit code. Configra exits with 1 for it, but Devella treats it as tooling it leaves alone, as [Tooling that Devella leaves alone](#tooling-that-devella-leaves-alone) describes, not as a failure.
   - Otherwise, map the exit codes: `1` for a validation or execution failure, `2` for unresolved conflicts, and `130` for an interruption. Devella never passes `--exit-code`, so the drift code `3` doesn't occur.
6. Offer hook activation separately. Pass `--install-hooks` only when the target is a Git repository root, which the Git stage ensures or the user already had. Activation needs the `lefthook` tool, which is one of Configra's default tools. On an `update`, check that the saved tool list still includes it, and skip activation with a notice when the user removed it. A site and its site children share one hook configuration; each standalone child gets its own. Configure independent repositories in separate Configra runs.
7. After the first successful tooling run for a target, format the root files Devella writes, as [File ownership](#file-ownership) describes.

## Preflight

When `devella install` starts, before the Docker check and the wizard, check that the running Node version is 24.15 or later, so an unsupported Node fails before the user answers any questions. `engines` alone only makes npm warn. Help, version, and debug output don't need the check.

Extend preflight so it fails before any project writes when a requirement is missing. On every run, check for DDEV 1.24.0 or later, the first release with full PHP 8.4 support, because Devella configures new projects with PHP 8.4. [DDEV 1.24.0 release](https://ddev.com/blog/release-v1240-php84) When Git setup or hooks are on, check for Git 2.0 or later, whether or not tooling is enabled. When tooling is enabled, also check:

- npm 11 or later.
- PHP 7.4 or later on the host when PHP tools are selected. Warn when the host PHP is older than the starters' `Requires PHP` of 8.4, because `php -l` would then check against an older PHP than the code targets.
- Composer 2.7 or later when PHP tools are selected. Preflight already checks that `composer --version` succeeds; compare its version too.
- The bundled Configra's contract: run `configra --version --json` and reject an output `version` other than `1` before calling `init` or `update`.

Read these minimums from `configra --version --json` once Configra reports them, as listed under [Configra dependencies](#configra-dependencies). Until then, keep them in one Devella constant matching Configra's current minimums: Node 24.15, npm 11, PHP 7.4, Composer 2.7, and Git 2.0.

## Reruns and failures

### Choosing `init` or `update`

- Use `update` when the target has `.configra/config.json` and `init` otherwise, because `init` stops when that file exists.
- `.configra/config.json` is the only Configra file Devella reads. It never reads `.configra/state.json`.

### Tooling that Devella leaves alone

In three cases, skip the tooling stage with a notice and leave every file alone. The install doesn't fail: print the completion messages, open the dashboard, exit with 0, and leave the `tooling.applied` record unchanged. Devella checks the first two itself before it runs Configra. The third comes from Configra's response.

- The saved config's `project` isn't the preset Devella would use for the target. The notice names the preset.
- The saved config's `version` isn't `1`. Devella's merge understands only version 1, and a higher version means a newer Configra wrote the file. The notice names the version.
- `.configra/state.json` was written by a newer Configra release than the bundled one. Configra stops with the `STATE_VERSION_NEWER` error and writes nothing, because an older release would otherwise write its older files back. The notice names the version and says to upgrade Devella or run Configra directly.

### The applied record

- After each successful tooling run, record the tooling-relevant settings under `tooling.applied` in Devella's saved configuration, keyed by the target's project-relative path, such as `.` or `wp-content/plugins/<slug>`. `devella-config.json` is committed, so an absolute path wouldn't match on a collaborator's checkout, and Devella would treat every child as new. They are the scope, the children with their prefix and text domain, and the commit-message mode. The next run compares against them to detect a change.
- `tooling.applied` is a known section that the wizard never asks about.
- Never delete the record when a run fails, because the merge below needs it to tell Devella's packages from the user's.
- This is an extra write to `devella-config.json`, after the save before preflight. It never creates the numbered backup used when the user starts over.

### Installing

Pass `--install` on every `init` and `update`. Configra runs its scoped `composer update` only when `composer.json` changed in the run or an install is pending. Otherwise it runs `composer install` when the tools are missing and skips Composer when they're installed, so repeating the flag leaves `composer.lock` and `package-lock.json` as they were.

An unchanged rerun is `update --cwd <target> --json --install`, plus `--install-hooks` when hooks are on. The saved `.configra/config.json` decides the rest.

Configra's `.configra/config.json` carries a versioned `$schema` URL, and `.configra/` holds other release stamps. When a Devella release moves the pinned Configra range, the next run that has another change rewrites them. A run with no other change reports no changes and exits 0, because a Configra upgrade alone isn't drift. Expect those stamp lines in the diff of a site repository's next real change.

### Merging Devella's changes

When the settings changed, such as a theme or plugin added or removed in Devella, don't pass Devella's own selections. `update --config <file>` uses the file in place of the saved selections, which would drop the user's Configra changes. Instead:

1. Read the target's `.configra/config.json`.
2. Change only what Devella owns. The `tooling.applied` record identifies it, so any other package in the selections is the user's. When a saved config exists but the record has nothing for the target, treat every child as new and add it.
3. Write the result to the temporary file and pass it with `--config`.

Devella owns:

- The packages it created, and their `wordpress.packages` prefix and text domain.
- The `commitMessages` mode, when its wizard answer changes.

Devella never edits the saved `languages` or `tools` lists. Configra keeps the PHP tools in them and switches them off and on itself as packages go and come.

Keep everything else: packages and settings the user added through Configra, and fields Configra maintains itself. Those include the saved conflict decisions, which the [conflict replay](#conflicts) relies on, and the `repositories` list, which Configra keeps for Node.js projects and leaves empty for a WordPress site. Read the file with a byte-order mark if it has one, and keep the mark, the indentation, and the line endings when writing the merged copy, as Configra does.

### Conflicts

Devella does not pass `--on-conflict`, so a conflict stops the run with exit code `2`, and Devella reports the affected files from the JSON result.

- In a terminal, ask "Resolve the conflicts now?" On yes, rerun the same `init` or `update` command with the same selections file through the runner's `inherit` mode, without `--json`, `--install`, or `--install-hooks`. Configra prints its preview, prompts for each conflict, and then asks for approval before it writes. Keep the selections file until that run ends.
- Never pass `--yes` in the replay. It skips the prompts and exits with 2 while conflicts are undecided.
- The replay only settles the conflicts. It prints no JSON, so a failed install during it couldn't be told apart from any other failure. It saves each "keep" decision in `.configra/config.json` and writes the replaced content, so the next run has no undecided conflicts.
- When the replay exits with 0, run the usual `--json` command with `--install`, plus `--install-hooks` when hooks are on, so the install and hook results are read from a JSON response as usual. That follow-up is always `update` without `--config`, even after a replay of `init`, because the replay saved the selections.
- Configra exits with 130 both when the user declines the changes and when they press Ctrl+C, so Devella can't tell the two apart and treats both as the user stopping. Print the rerun instruction below, skip the final "all finished" message, keep the admin dashboard closed, and exit with 130.
- When the replay exits with 2, conflicts are still undecided. Treat it as a tooling failure: print the rerun instruction and exit with 1, as [Reporting and retrying](#reporting-and-retrying) describes.
- On no, or outside a terminal, print the rerun instruction and exit with 1. The instruction says to rerun `devella install` in a terminal, which reaches the same conflict and offers to resolve it.
- Don't print a Configra command for a conflict. The selections file is gone by then, and a plain `update` reads Configra's saved config without Devella's pending changes, so it wouldn't reach the same conflict. After a conflict on `init`, `.configra/config.json` doesn't exist yet, so `update` would fail with `UPDATE_CONFIG_MISSING`.

These replay behaviors are part of Configra's caller contract and are tested there. Its prompt wording isn't part of the contract, so rely on the flow and the exit codes, and never match prompt text.

Configra's next release accepts a decision for each conflict from a `--json` caller. Devella can then show its own conflict prompts in place of the terminal replay.

### Dependency failures

Configra writes `composer.json` before installing, so a failed npm or Composer install can leave the new PHP tools missing from `composer.lock`.

- When Configra reports a dependency failure, print the retry command, `npx @cassidydc/configra@<bundled version> update --install`, to run in the affected target right away. Configra removes the `npm_config_package` setting that `npx` passes on from every command it runs, so the command works through `npx` without a workaround. Say to rerun `devella install` afterwards, which activates the hooks and records the successful run. The command names the package and the bundled version, such as `@cassidydc/configra@0.1.0`.
- If the user reruns Devella instead, the Composer stage's `composer install` stops before the tooling stage, with exit code 4. When that happens in a project that has `.configra/config.json`, say that a previous tooling install didn't finish and print the same retry command. Any other Composer failure is reported as before.
- Configra's scoped `composer update` adds the tools to the lock without changing the locked WordPress version. Devella doesn't repair the lock itself, because that would mean deciding which Composer packages belong to Configra.

### Reporting and retrying

- Report configuration conflicts, dependency failures, and hook failures separately.
- When WordPress succeeds and tooling fails, print the WordPress success, the tooling error, the site URL, and `ddev launch` as the way to open the site. Skip the final "all finished" message, don't open the admin dashboard, and exit with status 1. An interruption during tooling still exits with 130.
- After a configuration conflict or hook failure, retrying tooling is an ordinary rerun: continue the saved configuration, and the existing rerun safeguards skip completed WordPress work before the tooling stage runs again.
- After a dependency failure, use the printed Configra retry command first, because an ordinary rerun stops in the Composer stage.
- No resume checkpoint is added.

## Configra dependencies

Aligned with Configra at commit `956a780`, its `refactor` branch after milestone L. Update this line at each sync with Configra's plans.

Devella's integration depends on these Configra changes. Enable each scope choice by raising Devella's Configra version range to a release that ships what it needs; Devella doesn't detect features at runtime.

| Need                                                                                                                                                                                                                                                | Configra plan                              | Status  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------- |
| Configra 0.1.0 published to npm                                                                                                                                                                                                                     | 0.1.0, milestone M                         | Planned |
| `exports` keeps `./package.json` and the schema subpaths `./schemas/config.v1.json`, `./schemas/output.v1.json`, and `./schemas/version.v1.json`, the README lists what a caller may rely on, and a caller smoke test makes the calls Devella makes | 0.1.0, milestone K                         | Done    |
| Breaking changes to flags, JSON output, the config schema, diagnostic codes, and exit codes ship only in minor releases                                                                                                                             | 0.1.0, decision                            | Done    |
| Output `version` and config schema version bump on every breaking change during 0.x, and Configra reads the previous config version or rejects it with a migration message                                                                          | 0.1.0, decision                            | Done    |
| JSON error documents instead of stack traces for unexpected errors, and a separate `version.v1.json` schema for `--version --json`                                                                                                                  | 0.1.0, defect 4                            | Done    |
| A tool with nothing to check is kept in the saved list, left out of the generated setup, and reported with a `SELECTION_TOOL_NOTHING_TO_CHECK` warning                                                                                              | 0.1.0, defect 35                           | Done    |
| `--install` is safe to repeat                                                                                                                                                                                                                       | 0.1.0, defect 34                           | Done    |
| A state written by a newer release stops with the `STATE_VERSION_NEWER` error and writes nothing                                                                                                                                                    | 0.1.0, defect 8                            | Done    |
| Saved conflict decisions are respected on the next run, and the conflict-replay flow and its exit codes, 130 when approval is declined and 2 with `--yes` while conflicts are undecided, are part of the caller contract and tested                 | 0.1.0, defects 1 and 2, milestones C and K | Done    |
| Scenario tests for Devella's site layout, with and without packages, run with the selections and `.gitignore` Devella generates and its root files in their formatted state                                                                         | 0.1.0, milestone C                         | Done    |
| Devella's tarball tests run against the release candidate                                                                                                                                                                                           | 0.1.0, milestone L                         | Skipped |
| `wordpress-plugin` and `wordpress-theme` presets for standalone children                                                                                                                                                                            | Next release, step 1                       | Planned |
| Minimum Node, npm, PHP, Composer, and Git versions reported by `configra --version --json`                                                                                                                                                          | Next release, step 1                       | Planned |
| A decision for each conflict from a `--json` caller, which lets Devella show its own conflict prompts in place of the terminal replay                                                                                                               | Next release, step 1                       | Planned |
| `nested` layout for child-local tooling                                                                                                                                                                                                             | Next release, step 2                       | Planned |
| VS Code settings and recommendations                                                                                                                                                                                                                | Next release, step 4                       | Planned |

Notes on these dependencies:

- Build stage 5 against Configra at or after its milestone J. Defects 1, 2, 4, 8, 34, and 35 change behavior that Devella relies on, and milestone J is where the last of them lands. The statuses above were checked against Configra's code at `956a780`.
- Two of Devella's earlier workarounds were removed because Configra fixed the problems on its side: installing from the lock files on unchanged reruns (defect 34), and passing `languages` without `php` for a site without children (defect 35). Both fixes are in Configra's code at `956a780`, so the workarounds stay removed.
- Configra's milestone L skipped the optional run of Devella's tarball tests, because Devella's VM script doesn't take a Configra tarball yet. Stage 6 runs them against Configra's `refactor` branch, or against 0.1.0 once it's published.
- Configra 0.1.0 is staged with `npm stage publish --provenance` and published when the owner approves it, so it may appear on npm a little after its GitHub release. Stage 7 waits until `npm view @cassidydc/configra@0.1.0` finds it.
- Configra's scenarios copy the selections file, the `.gitignore` rules, and the formatted root files Devella generates. When any of them changes, update the scenarios in Configra to match.
- A configurable PHP command, such as `ddev php`, is in Configra's next-release plan under "Add only when needed". Devella doesn't depend on it.

Until the presets and the nested layout ship, Devella supports the two site rows of the scope table.

## Node version

Devella v3 requires Node 24.15 or later to match Configra.

- Set `engines.node` to `>=24.15.0`.
- Test on Node 24.15.0, the minimum, and the latest release in the CI matrix, in place of 22.13.0 and 24.
- Update the README, CLI reference, and changelog.

## Testing

Where each group of tests runs, under the [execution rules](#execution-rules):

| Tests                                                                                             | Where                                   |
| ------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Unit tests, linting, and formatting checks, which install nothing                                 | The development Mac                     |
| `npm run test:package` and the stage 6 contract test, which need no Docker                        | Both Tart VMs                           |
| Full installs through `npm run test:install`, with Docker, DDEV, WordPress, and Configra          | The Ubuntu VM, and the Mac's own Docker |
| The conflict replay under a pseudo-terminal, and the stubbed check that the admin dashboard opens | The Ubuntu VM                           |

Unit tests, with a fake command runner instead of running Configra:

- Mapping settings and scope to Configra configuration for every row of the scope table, including no `languages` or tool override for a site without children, the `commitMessages` answer, and a child with its own Git repository or a symbolically linked child left out with a notice. Validate every generated selections file against Configra's config schema, `@cassidydc/configra/schemas/config.v1.json`.
- Command construction for `init` and `update`, temporary file creation, and cleanup. Cover `--install` passed on every run, `update` without `--config` when tooling-relevant settings didn't change, and with merged selections when they did. In the merge, cover adding and removing a child with the saved `languages` and `tools` lists left alone, a user-set line width, a user-added package, and fields Configra maintains itself, including saved conflict decisions, surviving, and every child added when a saved config exists without a `tooling.applied` record.
- The three cases Devella leaves alone, which are another preset, a config `version` other than 1, and Configra's `STATE_VERSION_NEWER` error: each skipped with its notice, every file untouched, the install finishing with exit 0, and the `tooling.applied` record unchanged.
- The runner: a `--json` run capturing stdout without echoing it while streaming stderr, and the `inherit` mode handing the terminal to the child, with Devella surviving an interrupt and reading the child's exit code.
- The tooling questions hidden, and the tooling stage and its preflight checks skipped, when Configra can't be found.
- A response with `STATE_VERSION_NEWER` and exit code 1 treated as tooling left alone, not as a failure.
- Diagnostics: every diagnostic in a response printed with its severity, message, and path, on success and on failure, and the expected `SELECTION_TOOL_NOTHING_TO_CHECK` warnings for a site without children left out.
- Conflict handling for `init` and `update`: the replay prompt, the replay reusing the same selections file in the runner's `inherit` mode without `--json`, `--install`, `--install-hooks`, or `--yes`, the follow-up `update --json` with the install flags after exit 0, and the instruction to rerun Devella after exit 2 or 130, on no, or outside a terminal, with Devella exiting with 130 after a replay that exits with 130 and with 1 otherwise.
- The retry command printed right after a dependency failure, with the bundled version and the instruction to rerun Devella, and the outdated-lock message on the next run.
- Hidden prompts: the Git and tooling questions stay hidden until their stages turn them on.
- The Git and hooks conditions driven by an injected Git lookup, with no `git` binary: a repository root, a project inside a larger repository, and no repository.
- The Node check at the start of `install`, and preflight version comparisons for DDEV on both sides of 1.24, npm, Git, PHP, and Composer, and rejecting an unexpected `configra --version --json` contract.
- Parsing responses, rejecting unsupported `version` values and output that isn't JSON, treating an `INTERNAL_ERROR` document as a tooling failure, and classifying conflicts from `status` and `conflicts`, and dependency and hook failures from `phases`. Capture the fake responses from real runs of the packed Configra with `scripts/capture-fixtures.js`, and note the Configra commit they came from, so none is written by hand. The capture runs Configra for real, so it runs only inside `npm run test:vm` with a Configra tarball path, which copies the captured files back into `tests/fixtures/configra/` for the commit. Validate them against Configra's published schemas: `@cassidydc/configra/schemas/output.v1.json` for `init` and `update` responses, and `@cassidydc/configra/schemas/version.v1.json` for `--version --json`. Until the dependency is declared, use a copy of the schemas under `tests/fixtures/` that notes the same commit. Afterwards, import them from the installed package by those subpaths.
- `--php-version=8.4` passed when Devella creates the DDEV configuration, an existing configuration's `php_version` left unchanged, the warning when it's below 8.4 and a starter is created, including its mention of `php.targetVersion`, a Prettier-formatted `composer.json` and `devella-config.json` left unchanged by a rerun, and the root files Devella writes formatted after the first successful tooling run, with Prettier run from the target's `node_modules` without `npx`, and the pass skipped without a warning when Prettier isn't selected or installed.
- Starter and Git stages with temporary directories, including reruns that preserve existing files and repositories, a populated directory left without starters, the site `.gitignore` entry for standalone children, header values from `composer.lock`, the prefix and text domain passed to Configra, Git root detection for a child inside the site repository, a project inside a larger repository left uninitialized with hooks unavailable, and an existing `.gitignore` extended without losing lines.
- Reruns that turn tooling off or change the scope, including removing a child that moved to standalone from the site's selections.
- `devella-config.json` saved without `wordpress.adminUsername` and `wordpress.adminEmail`, including when an older file holds them, and the wizard asking for both on every run.
- The `tooling.applied` record: keyed by project-relative paths, written per target after tooling succeeds, kept after a failure, never prompted for, and never creating a numbered backup. Cover a child removed in a run that fails and still removed from the selections on the next run.
- Two drift checks. Every slug Devella's validation accepts passes Configra's package-path rule of letters, digits, `.`, `_`, and `-`. Once the dependency is declared, Devella's Node minimum equals the `engines.node` of the installed Configra, compared as versions, because Configra writes `>=24.15` and Devella writes `>=24.15.0`.
- Starter activation: on a fresh install only, skipped on a rerun, for an untouched directory, and when the DDEV PHP version is below 8.4, with the default theme activated when the starter theme isn't.
- Stage ordering, including the dashboard opening last, the dashboard staying closed and the final message skipped when tooling fails, exit 1 when tooling fails after WordPress succeeds, and exit 130 when tooling is interrupted after WordPress succeeds.

Integration tests, which install packages and so never run on the Mac outside the full-install exception:

- Stage 6 has two layers, and both take the Configra tarball path:
  - **Contract test, both VMs, no Docker.** Call Devella's tooling stage from the installed package on a prepared site directory that holds `wp-config.php`, the root files Devella writes, and a starter plugin. Exercise `init`, an unchanged rerun, a conflict on `init` and on `update`, and a dependency failure. Cause the dependency failure by pointing npm at an address nothing answers on for that run, through `npm_config_registry`, and Composer at a repository that can't be reached, so the failure stays inside the test's site directory. The test imports `src/install/tooling.js` from the installed package by its path, which works because Devella's `package.json` has no `exports` map. If one is added later, it must also expose a test entry for this.
  - **Full install, Ubuntu VM and the Mac's Docker.** Run `devella install` end to end through `npm run test:install`.
- Before Configra 0.1.0 is published, build and pack both repositories, install both tarballs in a clean consumer project, and invoke Configra through the installed Devella package. This exercises Configra's `exports`, `bin`, schemas, and shipped assets while either package can still change. Run it inside the VM script, which takes the path of a Configra tarball as an input. Produce that tarball with `npm pack` in Configra's repository. Configra's milestone L runs the same test against its release candidate. A CI job that checks out both repositories is optional. After publication, keep a smoke test that installs both packages from the registry, in the VM script and in `check.yml`, which already runs `test:package` on a standard runner.
- Verify that a fresh install activates the starter theme and plugin, that a rerun leaves the active theme and plugins alone, and that the generated checks pass on both starters in each naming style, namespace and function prefix.
- Verify site-only and site-with-children setups now, and standalone theme, standalone plugin, both standalone, and child-local tooling setups once Configra supports them. Confirm that files, dependencies, and hooks land at the selected boundaries.
- Fresh-install acceptance: `npm run lint` and `npm run format:check` pass at the site root, and a first commit of every file goes through the activated hooks, without the user changing anything.
- Confirm that an unchanged rerun, which passes `--install`, leaves `composer.lock` and `package-lock.json` unchanged.
- Exercise a rerun, a configuration conflict on `init` and on `update`, and a dependency install failure followed by the printed retry. Confirm that WordPress and tooling outcomes are reported separately, that the retry adds the tools to `composer.lock`, and that the locked WordPress version is unchanged.

## Execution rules

The owner set these rules on 2026-12-01. Configra's plan carries the same rules as of its commit `0348f40`.

### Start and pacing

- Don't start any stage until the owner says to.
- Once started, work through the stages continuously, without stopping for review. Stop only for a blocker that needs the owner's decision and would take a lot of work to undo if the guess were wrong. Otherwise decide, record the decision under [Decisions](#decisions) in the same commit, and continue.
- Stage 5 still waits for Configra at or after its milestone J. If stage 4 is done first, stop and tell the owner. Waiting for Configra isn't a decision to make alone.
- Don't publish to npm. Hand the release to the owner.

### Local checks before every push

- On the development Mac, run only the checks that install nothing: `npm test`, `npm run check`, `npm run lint:docs`, and `npm run lint:scripts`.
- Run everything that installs packages and runs their code in Tart VMs, never on the Mac. That covers `npm run test:package`, the packed-tarball integration tests, and any real run of Configra, which installs npm and Composer packages in its target.
- Use a fresh macOS Tart VM and a fresh Ubuntu Tart VM for each run, and delete both afterwards.
- Run anything that controls a desktop or needs a real interactive terminal in a Tart VM too. Devella automates both of its cases, as [The VM script](#the-vm-script) describes, so neither needs a desktop.
- Push only when these checks pass.

### Full installs with Docker and DDEV

- A macOS Tart VM can't run Docker, because macOS guests have no nested virtualization. An Ubuntu Tart VM can.
- Run the full-install tests, with Docker, DDEV, WordPress, and Configra, in the Ubuntu VM.
- Also run them on the development Mac's own Docker, to cover macOS. This is the one exception the owner approved to keeping installs off the Mac. Use a throwaway project directory and a DDEV project name with a random suffix, so it can't collide with a real project. Afterwards, even when a test fails, run `ddev delete --omit-snapshot --yes` on that project and remove the directory.
- In the macOS VM, run only the package and tarball tests that need no Docker.
- Never control the desktop on the Mac.
- Run full installs with `npm run test:install`. It installs into a throwaway directory with a randomly named DDEV project and cleans both up, even when a test fails. The VM script runs it in the Ubuntu VM. Run it on the Mac too, under the approved exception, as part of the checks before every push.

### The VM script

- Add a script, `npm run test:vm`, in stage 1, because `npm run test:package` already installs packages. It clones a macOS and an Ubuntu Tart base image, copies the working tree into each clone, installs what the tests need, runs the tests, and deletes the clones. Node.js 24.15, PHP, Composer, and Git go into both VMs, so both can run the contract test. The macOS base images include Git. Docker and DDEV go into the Ubuntu VM only.
- Install PHP 8.4 or later, to match the starters' `Requires PHP`: from the `ondrej/php` package source on Ubuntu, whose own packages stop at 8.3, and from Homebrew on macOS. Install Composer 2.7 or later. Set an environment variable that makes the tests fail, not skip, when `php` or `composer` is missing, as Configra's VM script does, so a failed install can't pass unnoticed.
- Clone the macOS VM from `ghcr.io/cirruslabs/macos-tahoe-base` and the Ubuntu VM from `ghcr.io/cirruslabs/ubuntu:24.04`. Confirm that tag exists when stage 1 starts, and record the confirmation under [Part 2 decisions](#decisions). Docker runs in the Ubuntu VM because containers don't need nested virtualization.
- Copy the working tree without `node_modules`, and run `npm ci` inside each VM, because packages installed on the Mac don't carry over.
- Accept an optional Configra tarball path. When it's given, install that tarball beside the packed Devella and run both stage 6 layers: the contract test in both VMs, and the full install in the Ubuntu VM. The tarball comes from `npm pack` in Configra's repository.
- Automate the two checks that would otherwise need a person:
  - Run the conflict replay under `script -qec` in the Ubuntu VM, which gives Configra a pseudo-terminal, and drive its prompts by writing to the input. This adds no dependency.
  - Replace `xdg-open` and set `BROWSER` in the Ubuntu VM with a stub that records the URL it receives, and check that `ddev launch` opened `wp-admin/` at the end of a full install.
- Tart 2.42.0 is installed. The base images already on the machine are `ghcr.io/cirruslabs/macos-sequoia-base` and `ghcr.io/cirruslabs/macos-tahoe-base`. No Ubuntu image has been pulled yet.
- The machine has other projects' VMs: `avendary-test`, `muxary-sequoia`, `muxary-tahoe`, and `statumo-test`. Never start, change, or delete a VM the script didn't create.
  - Name each clone with a unique prefix, `devella-test-` followed by a random suffix, which differs from the names Configra's script uses.
  - Delete only the clones this run created, by their exact names, even when a test fails or the run is interrupted. Never list or delete VMs by pattern.
- Apple's virtualization framework runs at most two macOS guests at once. Before cloning, check how many macOS VMs are running, and when the limit is reached, for example by another project's VMs or Configra's script, stop with a message that says so instead of failing partway.
- Configra's milestone A adds its own `npm run test:vm`, and its milestone L runs Devella's packed-tarball tests against Configra's release candidate. Its milestone L should call Devella's `npm run test:vm` with the release candidate's tarball path, rather than reproducing Devella's tests.
- List `npm run test:vm` and `npm run test:install` in `AGENTS.md` when they land, with the rule that install tests never run on the Mac outside the full-install exception, which uses `npm run test:install`.

### GitHub Actions

- Keep `check.yml` as a second check after the local one. The repository is public and the workflow uses a standard runner, so GitHub doesn't bill for it. Don't add larger runners.
- The cross-repository integration test runs locally in the VMs. A CI job for it is optional.

## Delivery

Implement in reviewable stages with a commit after each. Stages 1 to 6 can land before Configra 0.1.0 is published. CI stays green because `package.json` doesn't declare Configra until stage 7. Finish stage 6 by Configra's milestone L, whose launch gates run it. Update `CHANGELOG.md`, the CLI reference, the architecture document, and the summary of changes in `changes.md` in the stage that changes the behavior they describe.

Check a stage off, and add a dated line under it, in the commit that completes it. A stage is done when its "Done when" conditions hold and the [local checks](#local-checks-before-every-push) pass.

1. [x] **Node and test scripts.** Node 24.15 requirement, including the check at the start of `install` and the CI matrix, and the `npm run test:vm` and `npm run test:install` scripts, listed in `AGENTS.md`. Confirm the Ubuntu image tag.
   - Done when: the Node check has its unit tests, `check.yml` tests 24.15.0 and the latest release, `npm run test:vm` creates and deletes only its own clones in a run of `npm run test:package`, `npm run test:install` completes a full install in the Ubuntu VM and on the Mac and leaves no DDEV project or throwaway directory behind, including after a forced failure, and the image tag is recorded under [Decisions](#decisions).
   - Done on 2026-12-07. `npm run test:vm` passed in both VMs on Node 24.15.0, and `npm run test:install` passed in the Ubuntu VM and on the Mac, each with a forced failure that left no DDEV project or directory behind.
2. [x] **Wizard settings.** Wizard settings and validation, with the new prompts hidden.
   - Done when: the settings, their validation, and the hidden prompts have unit tests, and a saved configuration with the new sections round-trips.
   - Done on 2026-12-07.
3. [x] **Starters.** Starter files, the DDEV `php_version` setting with its DDEV 1.24 preflight check, and formatting-preserving JSON writes.
   - Done when: the starter, DDEV, and JSON-write unit tests pass, and a full install through `npm run test:install` activates the starters, in the Ubuntu VM and on the Mac.
   - Done on 2026-12-07.
4. [x] **Git.** Git setup with its Git 2.0 preflight check, which turns on the Git question, and saving `devella-config.json` without the administrator's username and email.
   - Done when: the Git, `.gitignore`, and store unit tests pass, and a full install creates the expected repositories in the Ubuntu VM and on the Mac.
   - Then stop and tell the owner if Configra hasn't reached milestone J.
   - Done on 2026-12-07. Configra's rebuild plan has no milestone checked off yet, at its commit `88746dc` with milestone A in progress, so the stages stop here until it reaches milestone J.
5. [ ] **Tooling stage.** Tooling stage, the runner's two additions, preflight checks, the Prettier formatting pass, and dashboard move, with Configra found through the injectable resolver and no dependency entry yet. Build it against Configra at or after its milestone J. It turns on the tooling questions, which show only when Configra can be found.
   - Done when: the fixtures have been recaptured from the Configra commit the stage builds against, the "Aligned with Configra" line under [Configra dependencies](#configra-dependencies) names that commit, every unit test under [Testing](#testing) passes against those fixtures, and the questions stay hidden when Configra can't be found.
6. [ ] **Integration tests.** Integration tests against packed tarballs of both packages, in two layers, run inside the VM script with the Configra tarball's path as an input.
   - Done when: the fixtures and the "Aligned with Configra" line match the Configra tarball the stage tests, the contract test passes in both VMs, and the full install passes in the Ubuntu VM and on the Mac, including the fresh-install acceptance, the unchanged rerun, the conflict replay, and the dependency failure.
7. [ ] **Dependency and release handoff.** After Configra 0.1.0 is published, which `npm view @cassidydc/configra@0.1.0` confirms: add `@cassidydc/configra` at `~0.1.0` to `dependencies`, read the schemas from the installed package instead of the fixture copy, add the registry smoke test to the VM script and `check.yml`, and update the README for the tooling setup.
   - Done when: `check.yml` passes with the declared dependency, and the registry smoke test passes in both VMs. The stages end here, with the work pushed and handed to the owner, who publishes both packages.

## Decisions

Recorded on 2026-12-01 by the owner. Add later decisions here, dated, in the commit that makes them.

- **Start.** No stage starts until the owner says to. After that, the stages run continuously, and only a costly-to-undo blocker that needs the owner stops them.
- **Release.** Agents don't publish to npm. The owner does.
- **Local checks.** Checks that install nothing run on the development Mac. Everything that installs packages and runs their code, controls a desktop, or needs a real terminal runs in fresh Tart VMs that are deleted after each run. Push only after these checks pass.
- **Full installs.** Run them in the Ubuntu VM and, as the one approved exception, on the Mac's own Docker in a throwaway directory. macOS Tart VMs can't run Docker.
- **VM safety.** The VM script touches only the VMs it creates, named `devella-test-` with a random suffix, and checks the two-macOS-guest limit before cloning.
- **VM images.** The VM script uses `ghcr.io/cirruslabs/macos-tahoe-base` and `ghcr.io/cirruslabs/ubuntu:24.04`.
- **Terminal and desktop checks.** Automated in the Ubuntu VM: the conflict replay under `script -qec`, and a `xdg-open` and `BROWSER` stub that records the dashboard URL. No desktop image.
- **Configra tarball.** Before 0.1.0, the VM script takes a Configra tarball path, produced with `npm pack` in Configra's repository. Configra is never linked into the Mac's checkout.
- **CI.** Keep `check.yml` on a standard runner as a second check. The repository is public, so it isn't billed. Don't add larger runners, and keep a CI job for the cross-repository test optional.

Recorded on 2026-12-07 during the stages.

- **Hidden questions.** A settings field marked `hidden` is never asked, validated, or executed. Stage 4 removes the mark from `git.enabled`, and stage 5 from the tooling fields. While the scope question is skipped, normalization sets `tooling.scope` to Site when tooling is on.
- **Conditions read active answers.** A question's condition and default read only answers that are active in this run, the same view normalization builds, so the wizard and the installer can't disagree, and a stale saved answer can't open a question. This also fixes stale custom theme or plugin answers asking their follow-up questions after the project type changed.
- **VM image tag.** `ghcr.io/cirruslabs/ubuntu:24.04` exists: the registry served its manifest on 2026-12-07, and the pull resolved it to `sha256:9e9d40768b0ebc54a2f63077bfd248c69c9f9bf0246539aa3d8668f5d0b35723`.
- **VMs one at a time.** `npm run test:vm` runs the macOS VM and then the Ubuntu VM, not both at once. The development Mac has 16 GB of memory, and a macOS guest, an Ubuntu guest running Docker, and Configra's VMs together exceed it. Its Ubuntu VM gets 8 GB for Docker. The VM script otherwise follows Configra's: a packed working tree shared read-only, `tart exec` through the guest agent, and deletion by exact name.
- **Unit test pattern.** `npm test` runs `node --test "tests/**/*.test.js"`. Node's default pattern also matches `test-*.js`, which would run `scripts/test-vm.js` and `scripts/test-install.js` as unit tests, so both scripts also refuse to run under the test runner.
- **Full-install driver.** `npm run test:install` calls `runCli` with scripted wizard answers and the real subprocess runner, instead of typing into a terminal, and fails on any question the saved configuration should have answered. It runs a fresh install and a rerun. On the Mac it records `ddev launch` without opening a browser. In the Ubuntu VM, where `DEVELLA_TEST_BROWSER_LOG` names the stub's log, it runs `ddev launch` for real and checks that the stub received `wp-admin/`. `--force-failure` stops the install after `ddev start`, so cleanup runs against a real DDEV project. `DEVELLA_EXPECT_PHP` makes a missing `php` fail the run.
- **CI's latest Node.** `check.yml` tests `24.15.0` and `latest`, which `actions/setup-node` resolves to the newest release.
- **Lock file engines.** The root `engines` entry in `package-lock.json` was edited by hand, because regenerating the lock would install packages on the Mac.
- **Starter content.** A theme starter is a classic theme with `style.css`, a complete `index.php` page that doesn't need `header.php`, and `functions.php`, which enqueues the stylesheet. A plugin starter is `<slug>.php` with an `init` hook. Both name their function with the namespace or the function prefix, and use the slug as the text domain and a `My_Theme`-style `@package` tag. A directory counts as new when it's empty, because the files stage has just created it. Starter files are created exclusively, so a rerun of Devella's own starter keeps its files and says that no starter files were added.
- **Missing `php_version`.** An existing `.ddev/config.yaml` without `php_version` is treated as below 8.4, so its starters warn and aren't activated, because the PHP DDEV defaults to can't be read from the file.
- **Activation order.** The WordPress stage activates starters before the default theme step, which then installs the default theme without activating it when a starter theme is active. The DDEV stage returns the configuration's PHP version for this check.
- **JSON layout.** The indentation of the first indented line of an existing JSON file, its line ending, and its final newline are kept when Devella rewrites it. A single-line or new file gets two spaces.
- **`.gitignore` block.** Devella's site entries live between `# Devella: site entries` and `# End of Devella's site entries`. Devella rewrites only that block, so a child added later or removed updates it, and Configra's lines after it stay. An entry the user already has elsewhere in the file is left out of the block, except a negation such as `!/wp-content/themes/<slug>/`, which only works after the rule it reopens. The block is appended to an existing file. Standalone child entries arrive with the standalone scopes.
- **Where `.gitignore` is written.** The Git stage writes it when the project is a repository root, including one the user already had, and when it is inside a larger repository. It writes nothing when the user declined Git and no repository exists.
- **Git lookup.** `findGitRoot` in `src/install/git.js` lands in stage 2, because the wizard's conditions need it. The installer runs it before the wizard and passes the result in with Configra's availability, which stays `false` until stage 5 adds the resolver.

Recorded on 2026-12-08 when Configra's 0.1.0 changes were checked against its code at `956a780`.

- **Configra 0.1.0 changes.** Configra's summary of its 0.1.0 changes for callers was checked against its README, `src/diagnostics.ts`, and the schemas in its `dist/schemas/`. Devella's code doesn't call Configra yet, so only this plan changed, apart from the byte-order mark below. The tooling stage leaves out a symbolically linked child like a child with its own repository, treats `INTERNAL_ERROR` as a tooling failure, matches diagnostics by code only, and keeps the `repositories` field in a merge. Devella never added the workarounds that Configra's summary says can go: it doesn't clear `npm_config_package`, never adds or removes the PHP tools itself, and passes no exclusions. The removed codes `SELECTION_TOOL_UNAVAILABLE` and `SELECTION_PHP_NEEDS_PACKAGE` appear nowhere in Devella.
- **Byte-order mark.** Devella reads `composer.json`, `composer.lock`, and `devella-config.json` with a leading byte-order mark, and keeps the mark when it rewrites one, as Configra does with the files both tools write. The tooling stage's merge of `.configra/config.json` uses the same JSON helpers.
