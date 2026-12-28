# Changelog for `devella`

## [Unreleased]

### Added

- Added the Devella logo, a symbol centered above a wordmark, to the README in light and dark versions, with a usage guide in `docs/business/identity/devella.md`.
- Set up development tooling with Configra after WordPress is installed, when Configra can be found: linting, formatting, and static analysis for the site and its custom theme and plugin, the packages those tools need, and Git hooks with a commit-message check when requested. Devella passes each custom directory's namespace or function prefix and its slug to Configra, asks what to do with each file Configra can't change without a decision, and formats `composer.json`, `devella-config.json`, and `wp-cli.yml` with the project's own Prettier afterwards. A tooling failure leaves the WordPress site working, and rerunning `devella install` retries it. A custom theme and plugin can instead get tooling of their own inside the site's repository, or be set up as standalone projects, each with its own Git repository, tooling, and hooks, which the site's repository ignores. Until Configra 0.1.0 is published and declared as a dependency, the tooling questions don't appear in a default install.
- Initialize a Git repository at the project root when requested, with a `.gitignore` for the site that keeps the user's lines, and check for Git 2.0 or later in preflight. The `.gitignore` also ignores Ray's `ray.php`, which holds the local project path, and DDEV's own `wp-config.php`, which gets new security keys on every `ddev start`. A `wp-config.php` without DDEV's `#ddev-generated` marker stays tracked.
- Add starter files to new or empty custom theme and plugin directories, named in the selected namespace or function-prefix style.
- Activate the custom theme and plugin on a fresh install, whether Devella wrote their starter files or the directory already held files, such as a clone of the site's repository.
- Check for a running Docker provider before opening the installation wizard, with retry and exit options.
- Added a user-facing summary of the refactor changes in `docs/references/generated/changes.md`.
- Added automated CLI and configuration regression tests with Node's built-in test runner.
- Added isolated npm package verification and CI checks on Node 24.15.0 and the latest Node release.
- Added `npm run test:install`, a full install with Docker and DDEV in a throwaway project that is always removed, and `npm run test:vm`, which runs the package and install tests in fresh macOS and Ubuntu Tart VMs. With `--configra <path>`, it also tests the tooling stage against that Configra: every scope, conflicts, failed installs, and moves between scopes, plus full installs with tooling in the Ubuntu VM.

### Changed

- Never save the administrator username or email in `devella-config.json`, which is meant to be committed; the wizard asks for them on every run, like the password.
- Check for PHP 8.4 or later on the host in preflight, before anything is written. Composer runs with the host's PHP, and the `composer.json` Devella creates requires PHP 8.4.
- Configure new DDEV projects with PHP 8.4, require DDEV 1.24.0 or later, and leave an existing project's `php_version` unchanged.
- Create `composer.json` without a package name or license, which used to be Devella's own.
- Write `composer.json` and `devella-config.json` only when their content changes, keeping each file's indentation, line endings, and byte-order mark. Files that start with a byte-order mark are read, as npm, Composer, and Configra read them.
- Added `git` and `tooling` sections to the saved configuration, validated like the other known sections. The tooling questions are asked only when Configra can be found.
- Open the WordPress admin dashboard at the end of the install, after the tooling stage, and only when every stage succeeded.
- With tooling on, check Node.js, npm, Git, and, for a custom theme or plugin, PHP and Composer against the minimum versions the installed Configra reports, before anything is written.
- Continue past an outdated `composer.lock` in the Composer stage when a tooling install didn't finish, so the tooling stage can add its PHP tools to the lock on the rerun.
- A question's conditions and defaults now read only answers that still apply, so a stale saved answer, such as a custom theme after switching to a plugin project, no longer opens its follow-up questions.
- Require Node.js 24.15 or later, matching Configra. `devella install` checks the running version before the Docker check and the wizard.
- Renamed the project from DDEV Local WP Setup to Devella, including the npm package, the `ddev-wp` executable (now `devella`), Composer package, repository links, and saved `devella-config.json` filename.
- Reorganized the CLI into explicit command, configuration, installation, template, and system modules using native JavaScript ESM.
- Replaced shared mutable installation settings and circular helper imports with explicit inputs and a shared subprocess runner.
- Hide the old toolset and VS Code options while preserving their saved configuration keys.
- Updated the package executable, declared supported Node versions, and removed the unused spinner dependency.
- Replaced shell-era usage instructions with current CLI and architecture documentation, and archived historical material.

### Fixed

- Restore the original devella installation completion message after the WordPress setup completion message, separated by a blank line.
- Add a blank line before and after the WordPress constant success messages in the Configuring DDEV output.
- Add a blank line after the final WordPress setup completion message.
- Restore the original startup directory note, capitalize wizard section headers, and show prompt hints.
- Save settings before preflight so answers survive missing Docker or other requirements.
- Add conditional PHP namespace/function-prefix choices and create the requested documentation TODO file.
- Handle Enquirer's Ctrl+C readline cleanup safely on Node 24+.
- Corrected informational flag precedence, header suppression, and error exit codes.
- Keep select choice metadata intact during interactive validation and warn users to check the target directory before continuing.
- Restore colored CLI headers and support `FORCE_COLOR` for terminals that do not report TTY output.
- Validate reused settings and disable debug paths consistently when logging is off.
- Preserve existing WordPress content and credentials on reruns and avoid duplicate setup records and hooks.

## [2.4.0] - 2026-07-25

### Changed

- Updated name from `ddev-wp-local-setup` to `ddev-local-wp-setup`.
- Updated name of `cassidydc-toolset` to `toolset-dev-wp`.

## [2.3.0] - 2026-03-20

### Added

- Added root `composer.json` file for copying.

### Changed

- Moved project repo from `https://github.com/jacobcassidy` to `https://github.com/CassidyDC`.
- Refactored package structure.
- Renamed package from `ddev-local-wordpress-script` to `ddev-local-wp-setup`.
- Updated the install script to create project config files in the `/wp-content` directory, instead of the server root.

## [2.2.4] - 2025-10-19

- Added NPM install.
- Added missing slash in directory path.
- Added new lines for CLI spacing.
- Refactored Git install.
- Removed `ddev wp core is-installed` conditional check.
- Updated `cp` command to include dot files.
- Updated dev toolset installation with error handling.

## [2.2.3] - 2025-10-18

- Replaced `ddev-wp-setup-script` text with `ddev-local-wp-setup`

## [2.2.2] - 2025-10-18

- Added CassidyDC Development Toolset install option.
- Added missing `SLEEP_HOOK` echo.
- Moved scripts into scripts directory and files under directories named after packages.
- Removed `.gitignore.txt` and `.editorconfig` files.
- Updated README instructions.

## [2.2.1] - 2025-08-20

- Added conditional rule for updating gitignore with custom theme slug.
- Added additional dev files and directories to `.gitignore`.

## [2.2.0] - 2025-08-01

- Refactored settings.

## [2.1.1] - 2025-07-22

- Added missing custom WP table prefix variable name.

## [2.1.0] - 2025-07-22

- Added setting and post-start hook for custom WP table prefix.

## [2.0.0] - 2025-07-21

This version refactors the install setup to separate WordPress Core files from the rest of the files, including wp-content.

- Replaced the default WordPress install with the `roots/wordpress` composer package for installing core files in the `wordpress` directory.
- Added a root `index.php` file to point to the WP Core `wordpress/index.php` file.
- Added a root `wp-cli.yml` file to point the WP CLI path to the `wordpress` directory.
- Refactored `.gitignore` file and renamed it to `gitignore.txt` since it's a template and not suppose to act as a real .gitignore file in this repo.
- Refactored and rename the `wp-starter-setup-module.sh` to `wp-install-module.sh`.
- Refactored DDEV post-start hooks install order so they get added to wp-config.php on the first start (previously they were only added after a restart).
- Renamed `wp-debug-log-setup-module.sh` to `ddev-post-start-hooks-module.sh`.

## [1.6.2] - 2025-04-02

- Fixed typos.
- Removed all development configuration files. (These files are now part of a separate repo located at `https://github.com/jacobcassidy/wp-dev-config-files`)
- Renamed `config.sh` to `settings.sh`
- Replaced `array()` with short syntax `[]`
- Restructured file organization to simplify setup.
- Updated AIO unlimited extension version.
- Updated README.md content for file restructure.
- Updated the default value for the local AIOMUE plugin to `false` since it's a paid plugin that needs a local file source.

## [1.6.1] - 2024-12-04

- Added 2s sleep timing to post-start hooks to allow system to finalize before execution.

## [1.6.0] - 2024-11-29

- Added check that email address is valid before running install script.
- Separated WP download and install processes and included relevant messages.
- Updated custom yellow terminal messages with black.

## [1.5.0] - 2024-11-28

- Added `$HIDE_DASHBOARD_WIDGETS` setting to remove default WordPress dashboard widgets and welcome panel.
- Updated `README.md` content for clarity.

## [1.4.1] - 2024-11-27

- Updated configuration file to have individual controls for WP debugging and env settings.
- Updated log directory creation logic to be dynamic.

## [1.4.0] - 2024-11-27

- Added `SCRIPT_DEBUG` to setup.

## [1.3.4] - 2024-11-25

- Fixed broken AIOMUE plugin unzip path.
- Updated README with note on Query Monitor plugin installation option
- Updated `$WP_SITE_TITLE` with default name and override option.

## [1.3.3] - 2024-11-25

- Added installation option for Query Monitor plugin and AIOMUE local path variable.

## [1.3.2] - 2024-11-24

- Added boolean install options for default and starter themes.
- Fixed the `$PROJECT_TITLE` value by using `awk` for capitalizing the first letter of each word.
- Updated the README to improve ability to quickly scan for the commands.

## [1.3.1] - 2024-11-24

- Added the `$PROJECT_TITLE` variable.
- Updated `$WP_SITE_TITLE` to use `$PROJECT_TITLE` variable.

## [1.3.0] - 2024-11-24

- Added the `PROJECT_NAME_SLUG` variable for the ddev project name, which replaces whitespaces with dashes and uppercase letters with lowercase letters in the `$PROJECT_NAME` variable.
- Updated `$WP_SITE_TITLE` to use `$PROJECT_NAME` variable.
- Updated `DEFAULT_WP_THEME_SLUG` value to `twentytwentyfive`.
- Updated `PROJECT_NAME` logic to remove any leading symbols.
- Updated cloned git removal message.

## [1.2.0] - 2024-11-11

- Added `.dev-assets`, `.env` and `vendor` to .gitignore list.
- Moved `constants.sh` inside `/modules`.

## [1.1.0] - 2024-10-06

- Fixed WP debugging config settings getting overwritten when restarting DDEV with the addition of `wp-debug-log-setup-module.sh`.
- Added boolean option for installing WP Debug.
- Refactored order script are run in.
- Added `CHANGELOG.md` file.
- Updated terminal colors used for various messages.
- Updated the `files/vscode-settings.json` file's CSS and HTML settings for formatting to WordPress Code Standard
- Renamed and moved `./scripts/script-variables.sh` to `./constants.sh`.
