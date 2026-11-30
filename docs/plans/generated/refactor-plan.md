# Devella v3 refactor plan

This plan covers the v3 refactor in two parts: restructuring the CLI, then integrating Configra for development tooling.

| Part                                                    | Status                                                 |
| ------------------------------------------------------- | ------------------------------------------------------ |
| [1. CLI restructure](#part-1-cli-restructure)           | Complete                                               |
| [2. Configra integration](#part-2-configra-integration) | Not started; stages 5 and later wait on Configra 0.1.0 |

## Part 1: CLI restructure

**Status:** Complete. The [architecture](../../references/generated/architecture.md) and [CLI reference](../../references/generated/cli.md) describe the result, and [changes](../../references/generated/changes.md) summarizes its user-visible effects. Those documents are the source of truth; this section records the goals and decisions.

### Goals

- Keep JavaScript and native ESM with JSDoc at key boundaries; add no build step or framework.
- Remove hidden dependencies between argument parsing, command handlers, prompts, and mutable installation settings, rather than only moving files.
- Fix ignored header flags, successful exit codes for invalid commands, unvalidated saved settings, and missing debug-path handling.

### Resulting structure

```text
bin/devella.js                # Executable wrapper and exit code

src/
  cli/                        # run.js, arguments.js, definition.js, wizard.js
    ui/                       # reporter.js, styles.js
  config/                     # settings, validation, normalize, store, names
  install/
    run.js                    # Ordered installation sequence
    preflight.js
    filesystem.js
    integrations/             # composer.js, ddev.js, wordpress.js
    templates/                # composer.js, php.js, ray.js, wordpress.js
  system/                     # process.js, paths.js

tests/                        # cli/, config/, install/, fixtures/
scripts/check-package.js      # Packed-tarball verification

docs/
  references/generated/       # cli.md, architecture.md, changes.md
  plans/generated/            # This plan
  archive/                    # Shell implementation and old design notes
```

### Decisions

- `runCli(argv, dependencies)` is import-safe. Only `bin/devella.js` reads process arguments and sets the exit code.
- Arguments are validated before dispatch, then resolved as help, version, debug, installation. Command metadata never loads the installer.
- The wizard returns a settings object that is passed explicitly to every stage as `{ rootDir, settings, runCommand, reporter }`. There is no mutable settings singleton.
- Reused saved values are validated like new answers. Unknown and deferred keys are preserved on save but excluded from execution. The password is never saved.
- The installation order is: Docker check → wizard → confirm → save settings → preflight → files and Composer → DDEV → WordPress. Settings are saved before preflight so answers survive a failed requirement check; preflight itself performs no other project writes.
- One subprocess runner handles streamed, captured, and silent output with explicit `cwd`, exit status, and signal handling.
- DDEV YAML is edited through the `yaml` document API; Composer settings are merged without dropping unrelated fields.
- Reruns detect installed WordPress, preserve user files and content, and avoid duplicate hooks, upload directories, and homepages. There are no resume checkpoints and no automatic rollback of external operations.
- The package and executable were renamed to `devella` during the refactor, and the saved settings file became `devella-config.json`. Configurations saved under the previous filename are not read. Command aliases and the settings structure are unchanged.

## Part 2: Configra integration

**Status:** Not started. Shipping depends on Configra 0.1.0 being published. Delivery stages 1–4 don't use Configra and can start now; stages 5 and later can be developed against a local link to the Configra repository (`npm link`) until 0.1.0 is on npm.

### Summary

Add development tooling to `devella install`. Devella provisions the DDEV site, the selected theme and plugin starters, and their Git repositories. Configra generates editable tooling configuration, declares and installs development dependencies, and activates Git hooks when requested.

Add `@cassidydc/configra` as a runtime dependency pinned to a tilde range, such as `~0.1.0`, because minor versions can break the contract during 0.x. Call Configra through its CLI and versioned JSON interface so the same setup can run from Devella or directly from Configra.

### Terminology

- **Child:** a custom theme or plugin directory created by Devella inside `wp-content`.
- **Standalone child:** a child with its own Git repository. It still lives inside the site; only its repository and tooling are independent of the site root. Configra's `wordpress-plugin` and `wordpress-theme` presets give it PHPStan with the WordPress stubs only. They don't scan the site's other plugins and themes, because a standalone repository's CI doesn't have them, so a standalone child can't see sibling code in analysis.
- **Site child:** a child tracked by the site repository and checked by the site's tooling. With Configra 0.1.0, the site's root tooling checks it as a selected package. Once Configra ships the `nested` layout, it can instead get its own child-local tooling, which is the only setup whose PHPStan scans its sibling plugins and themes.

### Installation order

The tooling integration extends the installer sequence to:

Docker check → wizard → confirm → save settings → preflight → files, starters, and Composer → Git → DDEV → WordPress → tooling → completion messages → admin dashboard.

### Starter files

Configra creates the manifests it needs, so starter files are not a Configra prerequisite. Devella generates them so new themes and plugins load and declare their requirements.

- Add a `src/install/starters.js` stage that writes starter files from `src/install/templates/`: a `style.css` header and `functions.php` for themes, and a main plugin file for plugins.
- Include `Requires PHP` and `Requires at least` in each theme and plugin header. Configra reads them to set the PHP and WordPress targets of the generated checks.
- Write a child `package.json` or `composer.json` only when Devella adds something to it, such as build scripts.
- Use the collected namespace or function prefix answers in generated PHP.
- Create files exclusively, like other generated files, so reruns preserve existing starters.

### Git setup

- Add a `src/install/git.js` stage that runs `git init` at each repository root: the project root for a site repository, and each standalone child.
- Write a `.gitignore` per repository. Devella owns the site-level entries for WordPress core, uploads, logs, `.ddev` generated files, third-party themes and plugins, and each standalone child's directory, so the site repository doesn't treat it as an embedded repository. Configra adds its own tool entries.
- Skip initialization when a repository already exists.

### Wizard settings

Add a `git` section and a `tooling` section to the saved configuration. Ask these questions after the theme and plugin questions, in this order:

| Setting           | Question                                       | Default | Shown when                                       |
| ----------------- | ---------------------------------------------- | ------- | ------------------------------------------------ |
| `git.enabled`     | Initialize Git repositories?                   | Yes     | Always                                           |
| `tooling.enabled` | Set up development tooling with Configra?      | Yes     | Always                                           |
| `tooling.scope`   | Where should tooling be configured?            | Site    | Tooling enabled and more than one choice applies |
| `tooling.hooks`   | Activate Git hooks for linting and formatting? | Yes     | Tooling and Git enabled                          |

Tooling is offered for a site without children too; it then covers Git hooks, commit-message checks, and formatting of the site's root files.

Scope choices depend on the Theme, Plugin, or Both selection and on what the bundled Configra version supports:

- **Site:** the default. Site children are checked by the site's root tooling.
- **Site with child-local tooling:** a separate choice once Configra ships the `nested` layout. Site stays the default.
- **Standalone theme, standalone plugin, or both:** once Configra ships the plugin and theme presets.

Until the presets ship, Site is the only choice and the question is skipped.

Validate these fields on continue like other known fields. Migrate the previously hidden `devConfig` keys once, after backing up the configuration:

- `devConfig.git` maps to `git.enabled`.
- `toolsetCustomTheme`, `toolsetCustomPlugin`, and `toolsetWPContent` map to `tooling.enabled` and seed `tooling.scope`.
- `vscodeWorkspaceSettings` and `vscodeRecommendations` stay deferred until Configra ships its VS Code option (next release, step 4), then map to that option.

Changing a setting on rerun:

- Turning tooling off skips the tooling stage. Existing tooling files stay in place.
- Changing the scope sets up the new target and warns that the old target's Configra setup stays in place. Moving or removing it is not supported in the first version.

### Configuration scope

Keep the existing Theme, Plugin, or Both choice for selecting what Devella scaffolds. The tooling scope selects where Configra runs.

| Devella scope                          | Configra runs | Target                      | Configra project and layout                                                      | Available from                    |
| -------------------------------------- | ------------- | --------------------------- | -------------------------------------------------------------------------------- | --------------------------------- |
| Site without children                  | 1             | Devella project root        | `wordpress-site`, default layout, with a tool list that omits the PHP tools      | Configra 0.1.0                    |
| Site with a theme, a plugin, or both   | 1             | Devella project root        | `wordpress-site`, default layout, with each child passed as `--package`          | Configra 0.1.0                    |
| Site with child-local tooling          | 1             | Devella project root        | `wordpress-site` with `--layout nested` and the selected child presets and paths | Configra nested layout            |
| Standalone plugin                      | 1             | `wp-content/plugins/<slug>` | `wordpress-plugin`                                                               | Configra plugin and theme presets |
| Standalone theme                       | 1             | `wp-content/themes/<slug>`  | `wordpress-theme`                                                                | Configra plugin and theme presets |
| Standalone theme and standalone plugin | 2             | Each child directory        | `wordpress-theme` and `wordpress-plugin`                                         | Configra plugin and theme presets |

Derive child paths from Devella's validated slugs.

For a site without children, pass an explicit tool list without `php-lint`, `phpcs`, and `phpstan`. The `wordpress-site` preset includes PHP, so its default tools include those three, and they check only selected packages. With no `--package`, Configra stops with `SELECTION_PHP_NEEDS_PACKAGE`.

The `wordpress-site` preset already leaves the root PHP files, the `wordpress/` core directory, uploads, logs, and third-party themes and plugins out of every check, so Devella passes no exclusions. Its PHP tools and hook globs cover only the selected packages, and Prettier's root glob is `*.{js,mjs,cjs,ts,mts,cts,json,md,yml,yaml}`.

A root `wp-config.php` is what makes Configra treat the directory as a site, so the tooling stage must run after the DDEV stage that creates it. The installation order already does.

### File ownership

Devella and Configra both write some project files. Each tool edits only the keys it owns and merges without removing others.

| File                 | Devella owns                                                                               | Configra owns                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Root `composer.json` | `roots/wordpress`, installer paths, the `roots/wordpress-core-installer` plugin permission | Tool packages in `require-dev`, tool scripts, the `dealerdirect/phpcodesniffer-composer-installer` plugin permission |
| Root `package.json`  | Nothing; Configra creates it                                                               | The whole file it creates, including `engines.node`, tool packages, and scripts                                      |
| Child manifests      | The files Devella creates, such as name, version, and build scripts                        | Tool packages and tool scripts it adds                                                                               |
| `.gitignore`         | WordPress, DDEV, site, and standalone child entries                                        | Its own tool entries                                                                                                 |
| Tool configs         | None                                                                                       | All generated lint, format, and hook configuration                                                                   |
| `.vscode/`           | None                                                                                       | Settings and recommendations, once Configra's VS Code option ships                                                   |

When a lock file exists, Configra installs Composer tools with `composer update <its packages> --with-dependencies --minimal-changes`, so the existing WordPress core lock is preserved. Configra adds its own `allow-plugins` entry. Devella's Composer merge already keeps entries it doesn't own, so a rerun preserves it.

### Installer integration

1. Add a `src/install/tooling.js` stage after WordPress setup and before the completion messages. Running after WordPress means a tooling failure never blocks a working site.
2. Move opening the WordPress admin dashboard (`ddev launch wp-admin/`) from the WordPress stage to the end of the installer, after tooling and the completion messages.
3. Resolve Configra's installed entry through `@cassidydc/configra/package.json` and its `bin` field. Invoke it with `process.execPath` and the shared subprocess runner.
4. On the first run for a target, write the selections to a temporary JSON file in the system temp directory, pass `init --cwd <target> --config <file> --json --install`, and delete the file afterwards. The file never contains the administrator password. After `init`, Configra's saved `.configra/config.json` is the source of truth for tooling selections.
5. Read the JSON response from stdout and treat stderr as progress and diagnostics. Check the response's `version` field (currently `1`) and fail clearly on any other value. Treat stdout that doesn't parse as one JSON document as a tooling failure and show stderr. Map Configra's exit codes: `1` for validation or execution failure, `2` for unresolved conflicts, and `130` for interruption. Devella never passes `--exit-code`, so the drift code `3` doesn't occur. With `--json`, Configra writes exactly one document to stdout and sends npm and Composer output to stderr.
6. Offer hook activation separately. Initialize Git at the repository root before passing `--install-hooks`, and include the `lefthook` tool in the selections, which Configra requires for hooks. A site and its site children share one hook configuration; each standalone child gets its own. Configure independent repositories in separate Configra runs.

### Preflight

Extend preflight so it fails before any project writes when tooling is enabled and a requirement is missing. Node 24.15 is already enforced by `engines`, Composer is already checked, and the bundled Configra version is fixed by the dependency. Add:

- npm 11 or later.
- Git 2.0 or later when Git setup or hooks are enabled.
- PHP 7.4 or later on the host when PHP tools are selected.

Read these minimums from `configra --version --json` once Configra reports them, as listed under [Configra dependencies](#configra-dependencies). Until then, keep them in one Devella constant matching Configra's current minimums: Node 24.15, npm 11, PHP 7.4, Composer 2.7, and Git 2.0.

### Reruns and failures

- On rerun, use `update` when the target has `.configra/config.json` and `init` otherwise. `init` stops when that file exists, so checking for it is the only state Devella reads.
- Pass `--config` to `update` only when Devella's tooling-relevant settings changed since the last run, such as a theme or plugin added in Devella. Record those settings after each successful tooling run in Devella's saved configuration to detect the change. Otherwise run `update --cwd <target> --json --install`, plus `--install-hooks` when hooks are on, and let the saved `.configra/config.json` decide. Passing `--config` on every run would overwrite changes the user made through Configra, and never passing it would miss children added in Devella.
- Configra's `.configra/config.json` carries a versioned `$schema` URL. When a Devella release moves the pinned Configra range, the next run that has another change rewrites that URL; a run with no other change reports no changes and exits 0. Expect that one-line diff in site repositories.
- Report configuration conflicts, dependency failures, and hook failures separately. Devella does not pass `--on-conflict`, so conflicts stop the run with exit code `2`. Report the affected files from the JSON result and the command that settles them interactively, such as `npx configra update` in the target directory, then rerun Devella.
- When WordPress succeeds and tooling fails, print the WordPress success and the tooling error, and exit with status 1.
- Retrying tooling is an ordinary rerun: continue the saved configuration, and the existing rerun safeguards skip completed WordPress work before the tooling stage runs again. No resume checkpoint is added.

### Configra dependencies

Devella's integration depends on these Configra changes. Enable each scope choice by raising Devella's Configra version range to a release that ships what it needs; Devella doesn't detect features at runtime.

| Need                                                                                                                                                                       | Configra plan        | Status  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------- |
| Configra 0.1.0 published to npm                                                                                                                                            | 0.1.0, milestone M   | Planned |
| `wordpress-plugin` and `wordpress-theme` presets for standalone children                                                                                                   | Next release, step 1 | Planned |
| `nested` layout for child-local tooling                                                                                                                                    | Next release, step 2 | Planned |
| VS Code settings and recommendations                                                                                                                                       | Next release, step 4 | Planned |
| `exports` keeps `./package.json` and the schema paths; calling from another tool is supported                                                                              | 0.1.0, milestone K   | Planned |
| Output `version` and config schema version bump on every breaking change during 0.x, and Configra reads the previous config version or rejects it with a migration message | 0.1.0, decision      | Planned |
| Minimum Node, npm, PHP, and Composer versions reported by `configra --version --json`                                                                                      | Next release, step 1 | Planned |
| JSON error documents instead of stack traces for unexpected errors                                                                                                         | 0.1.0, defect 4      | Planned |
| A scenario test for Devella's site layout                                                                                                                                  | 0.1.0, milestone C   | Planned |

Until the presets and the nested layout ship, Devella supports the two site rows of the scope table.

### Node version

Devella v3 requires Node 24.15 or later to match Configra.

- Set `engines.node` to `>=24.15.0`.
- Drop Node 22.13 from the CI matrix.
- Update the README, CLI reference, and changelog.

### Testing

Unit tests, with a fake command runner instead of running Configra:

- Mapping settings and scope to Configra configuration for every row of the scope table, including the tool list without PHP tools for a site without children.
- Command construction for `init` and `update`, temporary file creation, and cleanup. Cover `update` with `--config` when tooling-relevant settings changed and without it when they didn't.
- Parsing responses, rejecting unsupported `version` values and output that isn't JSON, and classifying conflicts, dependency failures, and hook failures. Validate the fake responses against Configra's published output schema so they can't drift from the real ones.
- Starter and Git stages with temporary directories, including reruns that preserve existing files and repositories, and the site `.gitignore` entry for standalone children.
- Settings migration from the deferred `devConfig` keys, and reruns that turn tooling off or change the scope.
- Stage ordering, including the dashboard opening last and the exit status when tooling fails after WordPress succeeds.

Integration tests:

- Install the packed Devella and Configra packages together in `test:package` or a separate CI job.
- Verify site-only and site-with-children setups now, and standalone theme, standalone plugin, both standalone, and child-local tooling setups once Configra supports them. Confirm that files, dependencies, and hooks land at the selected boundaries.
- Exercise a rerun, a configuration conflict, and a dependency install failure. Confirm that WordPress and tooling outcomes are reported separately and that the WordPress core lock is unchanged.

### Delivery

Implement in reviewable stages with a commit after each. Stages 1 to 4 can land before Configra 0.1.0 is published. Update `CHANGELOG.md`, the CLI reference, and the architecture document in the stage that changes the behavior they describe.

1. Node 24.15 requirement.
2. Wizard settings and migration.
3. Starter files.
4. Git setup.
5. Tooling stage, preflight checks, and dashboard move. Waits until `@cassidydc/configra` 0.1.0 is published; develop it against a local link until then.
6. Integration tests against the published Configra 0.1.0.
7. README update for the tooling setup.
