# CLI reference

## Commands and flags

| Argument      | Alias | Behavior                                                       |
| ------------- | ----- | -------------------------------------------------------------- |
| `install`     | `i`   | Run the interactive installation wizard.                       |
| `--help`      | `-h`  | Display usage, commands, flags, and examples.                  |
| `--version`   | `-v`  | Print only the package version.                                |
| `--debug`     | `-d`  | Display package, project directory, command, and flag details. |
| `--no-clear`  | `-nc` | Keep existing terminal output.                                 |
| `--no-header` | `-nh` | Suppress the CLI header.                                       |

Arguments are validated before dispatch. Unknown arguments or multiple commands fail, even when combined with an informational flag. For valid input, help takes precedence over version, version over debug, and debug over installation. No command defaults to help. Suppression flags alone also display help.

Successful actions and explicit `exit` cancellation return status 0. Invalid arguments and installation failures return status 1. Ctrl+C during prompting or subprocess execution returns status 130. Colors are enabled when output is a terminal; set `FORCE_COLOR=1` to enable them in other environments or `NO_COLOR=1` to disable them. `FORCE_COLOR=0` disables colors.

## Installation flow

`devella install` first checks that Node.js is 24.15 or later, then checks for a running Docker provider. Help, version, and debug output don't check the Node.js version.

1. Show the original directory check note with the current target directory.
2. Offer to reuse an existing configuration or start from scratch.
3. Collect missing or invalid enabled settings. Always request the administrator username, password, and email.
4. Ask for `run` or `exit` confirmation.
5. Save settings, excluding the administrator username, password, and email. Back up a replaced configuration when restarting.
6. Check project paths, file compatibility, dependencies, Docker availability, and DDEV project registration. The dependency checks require PHP 8.4 or later on the host, DDEV 1.24.0 or later, and Git 2.0 or later when Git setup or hooks are on. With tooling on, they also compare Node.js, npm, Git, and, for a custom theme or plugin, PHP and Composer with the minimum versions the installed Configra reports. Saved answers can be reused if a requirement is unavailable.
7. Create missing project files and directories, then install WordPress core dependencies through Composer.
8. Add starter files to new or empty custom theme and plugin directories. Their `Requires at least` header comes from the WordPress version in `composer.lock`.
9. Initialize the site's Git repository when requested and the project isn't in one, add Devella's entries to `.gitignore`, and give each standalone theme or plugin a repository of its own.
10. Configure DDEV, with `--php-version=8.4` when creating a configuration, update managed WordPress hooks and upload directories, and start the server.
11. Check whether WordPress is installed, install it if necessary, activate the custom theme and plugin on a fresh install, and apply supported settings.
12. Set up development tooling with Configra, when tooling is on and Configra can be found, as [Development tooling](#development-tooling) describes.
13. Open the admin dashboard.

Preflight performs no project writes. A failed later stage stops subsequent stages and leaves already completed external operations in place. Fix the reported problem and rerun; the installer does not provide transactional rollback or a persisted resume checkpoint.

## Development tooling

The tooling questions follow the Git question, and they are asked only when Devella can find Configra. Until Configra 0.1.0 is published and Devella declares it as a dependency, a default install doesn't find it, asks none of them, and skips the tooling stage and its checks.

| Question                                           | Default | Asked when                                                       |
| -------------------------------------------------- | ------- | ---------------------------------------------------------------- |
| Set up development tooling with Configra?          | Yes     | Configra can be found                                            |
| Where should tooling be configured?                | Site    | Tooling is on and the install creates a custom theme or plugin   |
| Activate Git hooks for linting and formatting?     | Yes     | Tooling is on and a tooling target will be a Git repository root |
| How should the commit-message hook check subjects? | Plain   | Hooks are on. The choices are Plain, Conventional, and Off       |

The stage runs after WordPress is installed, so a tooling failure never blocks a working site. Configra writes the tooling configuration, adds the tools to `package.json` and `composer.json`, installs them with npm and Composer, and activates the Git hooks when they were requested and its target is a repository root.

The scope decides where Configra runs:

- **Site,** the default: once at the project root, with the `wordpress-site` preset. The site's tooling checks the custom theme and plugin, and its PHPStan sees sibling plugins and themes.
- **Site with child-local tooling:** once at the project root, with the `wordpress-site` preset in Configra's `nested` layout. The custom theme and plugin each get tooling files, packages, and scripts of their own, so their checks run from their own directories as well as from the site root, whose `lint` and `format:check` scripts run theirs too. They stay in the site's repository and share its hooks.
- **Standalone theme, Standalone plugin, or Standalone theme and plugin:** once in each chosen directory, with the `wordpress-theme` or `wordpress-plugin` preset. A standalone theme or plugin is a project of its own: the Git stage gives it its own repository, the site's `.gitignore` ignores it, and it gets its own tooling files, packages, and hooks. Its PHPStan sees only the WordPress stubs. A custom directory that stays with the site is still checked by the site's tooling, in a run of its own at the project root.

Child-local tooling is offered when the install creates a custom theme or plugin. A standalone scope is offered for the custom directories the wizard creates, when the answer to the Git question is yes. When the project is already in a Git repository, the Git question asks only about a repository for a standalone theme or plugin.

- **First run.** Devella passes its own selections: the custom theme and plugin as the site's packages, each with its namespace or function prefix and its slug as the text domain, and the commit-message mode. A standalone theme or plugin gets the same two values for itself. A custom directory that is its own Git repository or a symbolic link is left out of the site's tooling with a notice, because Configra doesn't check those as part of a site. For a site without a custom theme or plugin, the PHP checks start once it has one.
- **Reruns.** Configra's saved `.configra/config.json` is the source of truth. Devella changes only what it owns in it, which is the packages it created, their prefix and text domain, and the commit-message mode when that answer changed. Packages and settings changed through Configra stay. When nothing Devella owns changed, the rerun only checks that the tooling is installed.
- **Conflicts.** When a file Configra would change already has other content, Devella shows the file and Configra's explanation, and asks whether to keep the project's content, replace it with Configra's, or stop and decide later. Stopping, or running without a terminal, ends the install with status 1, and rerunning `devella install` in a terminal asks again.
- **Failures.** When WordPress succeeded and tooling failed, Devella prints the tooling error, the site's address, and `ddev launch` as the way to open it, doesn't open the dashboard, and returns status 1. A failed npm or Composer install names the package manager. When the Git hooks can't be activated, for example because another hook manager owns them, Configra stops before it writes anything, and Devella shows its reason and says to fix it or to answer no to the hooks question. Rerunning `devella install` retries the tooling. After a failed Composer install, the rerun's Composer stage warns that `composer.lock` is out of date and continues, and the tooling stage then adds the tools to the lock.
- **Tooling left alone.** Devella skips the stage with a notice, and the install still succeeds, when `.configra/config.json` uses another preset or another config version, or when a newer Configra release wrote the project's tooling state. A `.configra/config.json` that isn't a JSON object is a tooling failure that names the file.
- **Formatting.** After every successful run, Devella formats `composer.json`, `devella-config.json`, and `wp-cli.yml` with the project's own Prettier, so the files it writes pass the site's formatting check and its pre-commit hook.

Turning tooling off on a rerun skips the stage and leaves the existing tooling files in place. Changing the scope between Site and child-local tooling changes the layout in the site's saved selections, and Configra moves the checks: it adds each directory's own tooling, or removes it and names each directory that lost it, whose tool entry files stay for you to delete. Devella changes the layout only when the scope answer changed, so a layout set through Configra stays. Changing a custom directory from a site scope to a standalone scope removes it from the site's Configra selections, then gives it its own repository and tooling, and leaves the site's own tooling in place. The directory stays in the site until its removal from the site's tooling succeeds. A directory you added to the site's tooling through Configra isn't moved: deselect it there first. When the site's repository already tracks the directory's files, Devella says how to stop tracking them there. Moving a standalone directory back under the site's tooling isn't supported: it keeps its own repository, so the site's tooling leaves it out with a notice.

## Settings compatibility

The saved filename remains `devella-config.json`, with the `ddev`, `wordpress`, `plugin`, `theme`, `git`, `tooling`, and `devConfig` sections. The `git` and `tooling` sections hold the Git and Configra tooling answers, and `tooling.applied` records the tooling settings each tooling run applied, keyed by the target's project-relative path, such as `.` or `wp-content/plugins/<slug>`. The wizard never asks about `tooling.applied`, and starting from scratch keeps it, because Configra's saved selections stay on disk too. The Git question is asked when the project isn't in a Git repository, and the tooling questions when Configra can be found. The file is meant to be committed, so it never holds the administrator username, password, or email, and saving drops them from an older file. Missing sections are collected normally; sections present with invalid shapes, or invalid JSON, must be corrected or replaced by choosing to start from scratch.

Unknown and deferred keys are preserved when continuing, but only enabled, known fields enter execution settings. Disabled custom theme/plugin fields and debug paths do not trigger filesystem creation. Disabling logging sets `WP_DEBUG_LOG` to false.

Saved core and log paths retain their leading-slash convention, such as `/wordpress` and `/wp-content/logs/wp-errors.log`. These are relative to the project, not your computer's filesystem root. Traversal segments and symlinks leading outside the project are rejected.

Restart backups use names such as `devella-config_000.bak`, incrementing beyond existing numbered backups. A restart resets saved choices; the original configuration, including unknown keys, remains available in its backup.

## Files and existing projects

Default output includes:

```text
.ddev/config.yaml             # DDEV configuration and post-start hooks
wordpress/                   # Composer-installed core; directory is configurable
wp-content/
  plugins/
  themes/
  logs/                      # When debug logging uses the default path
  docs/TODO.md               # Optional
composer.json
composer.lock
devella-config.json
index.php
wp-cli.yml
wp-config.php                # Managed by DDEV
wp-config-ddev.php            # Managed by DDEV
```

With tooling on, Configra adds its own files: `.configra/`, `package.json`, `package-lock.json`, the tools' entry files such as `eslint.config.js`, `.editorconfig`, `.gitattributes`, `lefthook.yml` for the Git hooks, and its lines in `.gitignore` and `composer.json`. With child-local tooling, the custom theme and plugin each hold a `.configra/` directory, entry files, `package.json`, and lock files of their own, while the selections, `lefthook.yml`, and `.gitattributes` stay at the project root. In a standalone scope they are in the standalone theme or plugin's directory, with a `.git` directory of its own.

Ray adds `.ddev/php/php-ray.ini`, `.ddev/web-build/Dockerfile`, and `ray.php`. `ray.php` holds the absolute path of the project on your machine, so the site's `.gitignore` ignores it. Custom theme and plugin choices create their directories and, when a directory is new or empty, starter files: `style.css`, `index.php`, and `functions.php` for a theme, and `<slug>.php` for a plugin. A directory that already holds files gets none. On a fresh install, the custom theme and plugin are activated. Starters written in that run are skipped when DDEV's PHP is below their `Requires PHP: 8.4`. A directory that already held files, such as a clone of the site's repository, is activated when WordPress recognizes a theme or plugin in it, and a refusal from WordPress is reported as a warning. The documentation choice creates `wp-content/docs/TODO.md`.

Existing files are not regenerated. `index.php`, `wp-cli.yml`, and Composer's WordPress install directory must agree with the selected core path. Custom bootstraps must be reviewed and aligned manually. DDEV must use the WordPress project type and project-root docroot, and its name must match the wizard setting. A project name already registered to another directory cannot be reused.

Composer settings are merged without removing unrelated dependencies, scripts, or extra fields. `composer.json` and `devella-config.json` are written only when their parsed content changes, in the file's existing indentation, line endings, and byte-order mark. A file that starts with a byte-order mark, as some Windows editors write, is read like any other. Existing `roots/wordpress` constraints are retained and installed with `composer install`; new projects add it with `composer require --dev`. Explicitly disabled Composer plugin permission must be resolved before installation.

YAML editing preserves unrelated configuration and comments, although serialization may normalize formatting. The installer manages `use_dns_when_possible`, its WordPress constant-setting post-start hooks, and required upload directories. Hooks setting those same managed constants are replaced; other hooks are retained.

On an existing site, administrator credentials, posts, comments, active themes, and configured static front pages are preserved. Selecting a default theme ensures it exists as a fallback. Cleanup of default posts, bundled plugins, and dashboard widgets runs only immediately after a fresh core installation.
