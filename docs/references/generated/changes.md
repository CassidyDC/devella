# Changes in the Refactored CLI

This document summarizes the user visible changes introduced by the v3 refactor.

## Wizard questions and wording

- The wizard begins with a two-line warning showing the current project path and reminding users that files and DDEV configuration will be created there. A blank line separates it from the continue/exit prompt.
- Section headings now use capitalized names, such as `Installation Wizard`, `DDEV Settings`, and `WordPress Settings`.
- Prompt hints explain defaults and the effect of choices. Hints remain visible beside prefilled answers.
- The project type question is a working selection menu for Theme, Plugin, or Both.
- The permalink question refers to using the postname slug.
- When creating a custom theme or plugin directory, the wizard asks whether to use official PHP namespacing style. The default is yes. It then asks for either a namespace or a function prefix, depending on that choice. The suggested namespace comes from the theme's or plugin's name, and the hint shows how to put a vendor name in front of it.
- The documentation question asks whether to add `wp-content/docs` with a `TODO.md` file. The default is yes.

## Generated project content

- WordPress core is installed by Composer in its own directory, defaulting to `wordpress`; the root bootstrap and WP-CLI configuration point to it while `wp-content` remains at the project root.
- The wizard can create custom theme and plugin directories, `wp-content/docs/TODO.md`, and optional Spatie Ray connection files.
- A new or empty custom theme directory gets `style.css`, `index.php`, and `functions.php`, and a new or empty custom plugin directory gets a main plugin file named after its slug. Their PHP uses the namespace or function prefix answer. Headers declare `Requires PHP: 8.4` and `Requires at least` set to the major and minor WordPress version in `composer.lock`. A directory that already holds files, such as a cloned theme, is left untouched.
- A fresh install activates the custom theme and plugin: starters written in that run, and directories that already held files, such as a clone of the site's repository, when WordPress recognizes a theme or plugin in them. A rerun keeps the active theme and plugins. The default theme, when selected, is installed as a fallback and activated only when the custom theme isn't.
- New DDEV projects use PHP 8.4. An existing project's `php_version` is never changed; when it's below 8.4 and a starter is created, the installer warns that the starter won't activate and skips its activation.
- A new `composer.json` has no `name` and no `license`, so it doesn't claim either for your site.
- Updates to `composer.json` and `devella-config.json` compare content, not text, and keep the file's indentation, line endings, and byte-order mark, so files formatted by the project's own Prettier aren't rewritten.
- Existing generated files are preserved. Reruns skip WordPress core installation and new-install cleanup, preserve existing content and credentials, and avoid duplicate managed DDEV hooks.
- The wizard asks whether to initialize Git repositories when the project isn't in a repository yet. The site repository gets a `.gitignore` with Devella's site entries in a marked block: the WordPress core directory, `/vendor/`, uploads, the log directory, All-in-One WP Migration backups, third-party themes and plugins except the custom ones, `wp-config-ddev.php`, the `wp-config.php` that DDEV manages, Ray's `ray.php`, which holds the local project path, and numbered config backups. An existing `.gitignore` keeps the user's lines and order. A project that is already a repository root isn't initialized again, and a project inside a larger repository is never initialized; it still gets the `.gitignore`.
- When Configra can be found, the wizard asks whether to set up development tooling with it, whether to activate Git hooks, and how the commit-message hook checks subjects. The installer then runs Configra at the project root after WordPress is installed. Configra adds linting, formatting, and static analysis for the site and its custom theme and plugin, installs the tools with npm and Composer, and activates the hooks. Devella asks what to do with each file Configra can't change without a decision, and formats the root files it writes with the project's Prettier. A custom theme and plugin can instead get tooling of their own inside the site's repository, or be standalone projects, each with its own Git repository, tooling, and hooks, which the site's repository ignores. Until Configra 0.1.0 is published and declared as a dependency, a default install asks none of these questions.
- The old toolset and VS Code options remain deferred. Their old saved configuration keys are preserved when continuing an existing configuration.

## Color and terminal output

- The package header text, wizard headings, warnings, and errors use color when color output is enabled. The package header border remains plain.
- Colors are detected from terminal output. `FORCE_COLOR=1` can enable them when output is not detected as a terminal; `NO_COLOR=1` disables automatic color detection.
- Clear-screen behavior is limited to terminal output and can be disabled with `--no-clear`.

## Installation workflow

- Devella requires Node.js 24.15 or later. `devella install` checks the running version before anything else and stops with an explanation on an older release.
- Before showing setup questions, the CLI checks Docker and asks the user to start the provider and retry if it is unavailable.
- The final `run` confirmation saves the collected settings before preflight checks. The config omits the administrator username, password, and email, because it's meant to be committed, so a rerun can reuse other answers after a missing Docker or other preflight requirement is fixed.
- Existing configurations can be continued or replaced. Continuing validates known values and asks again for missing or invalid settings; the administrator username, password, and email are always requested again.
- Preflight requires PHP 8.4 or later on the host, because Composer runs with it and the `composer.json` Devella creates requires it.
- Preflight requires Git 2.0 or later when Git setup is on.
- Preflight requires DDEV 1.24.0 or later, the first release with full PHP 8.4 support.
- Preflight checks project paths, existing files, Composer and DDEV configuration, required commands, Docker availability, and project registration before generated setup files or external setup commands are changed.
- With tooling on, preflight also compares Node.js, npm, Git, and, for a custom theme or plugin, PHP and Composer with the minimum versions the installed Configra reports.
- The installer then prepares project files, Composer dependencies, DDEV, WordPress, and development tooling in sequence. A failed step stops later work; completed external operations are not automatically rolled back.
- The WordPress admin dashboard opens at the very end, after the tooling stage. When WordPress succeeded and tooling failed, the installer reports the tooling error and the site's address, leaves the dashboard closed, and returns status 1. Rerunning `devella install` retries the tooling.

## CLI and package structure

- The executable is `devella install`, implemented as a native JavaScript ESM package with separate CLI, configuration, installation, template, and system modules.
- Help, version, debug, and installation actions are parsed explicitly. Invalid arguments and failed installation steps return nonzero exit codes; Ctrl+C returns status 130.
- Subprocesses run with explicit working directories and argument arrays instead of shell-built commands. Informational commands do not load the installer.
