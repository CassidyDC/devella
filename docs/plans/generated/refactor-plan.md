# Devella v3 refactor plan

This plan covers the v3 refactor in two parts: restructuring the CLI, then integrating Configra for development tooling.

| Part                                                    | Status      |
| ------------------------------------------------------- | ----------- |
| [1. CLI restructure](#part-1-cli-restructure)           | Complete    |
| [2. Configra integration](#part-2-configra-integration) | Not started |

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
- The package and executable were renamed to `devella` during the refactor; aliases and the saved configuration format otherwise remain compatible.

## Part 2: Configra integration

**Status:** Not started.

### Summary

Add development tooling to `devella install`. Devella provisions the DDEV site, the selected theme and plugin starters, and their Git repositories. Configra generates editable tooling configuration, declares and installs development dependencies, and activates Git hooks when requested.

Add `@cassidydc/configra` as a runtime dependency with a pinned compatible version range. Call Configra through its CLI and versioned JSON interface so the same setup can run from Devella or directly from Configra.

### Terminology

- **Child:** a custom theme or plugin directory created by Devella inside `wp-content`.
- **Standalone child:** a child with its own Git repository. It still lives inside the site; only its repository and tooling are independent of the site root.
- **Site child:** a child tracked by the site repository and checked by the site's tooling. With Configra 0.1.0, the site's root tooling checks it as a selected package. Once Configra ships the `nested` layout, it can also get its own child-local tooling.

### Prerequisites

Devella currently creates empty theme and plugin directories and defers Git setup. Configra needs manifests and repository roots to target, so these stages come first.

#### Starter files

- Add a `src/install/starters.js` stage that writes theme and plugin starter files from `src/install/templates/`: a `style.css` header and `functions.php` for themes, a main plugin file for plugins, and a `composer.json` and `package.json` manifest for each child.
- Use the collected namespace or function prefix answers in generated PHP.
- Create files exclusively, like other generated files, so reruns preserve existing starters.

#### Git setup

- Add a `src/install/git.js` stage that runs `git init` at each repository root: the project root for a site repository, and each standalone child.
- Write a `.gitignore` per repository. Devella owns the site-level entries for WordPress core, uploads, logs, `.ddev` generated files, and third-party themes and plugins. Configra may append tool-specific entries.
- Skip initialization when a repository already exists.

### Wizard settings

Add these questions to a `tooling` section of the saved configuration, shown after the theme and plugin questions:

| Setting           | Question                                       | Default | Shown when                         |
| ----------------- | ---------------------------------------------- | ------- | ---------------------------------- |
| `tooling.enabled` | Set up development tooling with Configra?      | Yes     | Always                             |
| `tooling.scope`   | Where should tooling be configured?            | Site    | Tooling enabled                    |
| `tooling.hooks`   | Activate Git hooks for linting and formatting? | Yes     | Tooling enabled                    |
| `git.enabled`     | Initialize Git repositories?                   | Yes     | Always; required when hooks are on |

Scope choices depend on the Theme, Plugin, or Both selection: Site (children checked by the site), each child standalone, or both children standalone. Offer only the choices the installed Configra version supports, as listed under [Configra dependencies](#configra-dependencies). Until Configra ships plugin and theme presets, the scope question offers only Site, so skip it.

Validate these fields on continue like other known fields. The previously hidden `devConfig` keys are migrated once: `devConfig.git` maps to `git.enabled`; `toolsetCustomTheme`, `toolsetCustomPlugin`, and `toolsetWPContent` map to `tooling.enabled` and seed `tooling.scope`; and `vscodeWorkspaceSettings` and `vscodeRecommendations` stay deferred. Back up the configuration before migrating.

### Configuration scope

Keep the existing Theme, Plugin, or Both choice for selecting what Devella scaffolds. The tooling scope selects where Configra runs.

| Devella scope                          | Configra runs | Target                      | Configra project and layout                                                      | Available from                    |
| -------------------------------------- | ------------- | --------------------------- | -------------------------------------------------------------------------------- | --------------------------------- |
| Default site                           | 1             | Devella project root        | `wordpress-site`, default layout                                                 | Configra 0.1.0                    |
| Site with a theme, a plugin, or both   | 1             | Devella project root        | `wordpress-site`, default layout, with each child passed as `--package`          | Configra 0.1.0                    |
| Site with child-local tooling          | 1             | Devella project root        | `wordpress-site` with `--layout nested` and the selected child presets and paths | Configra nested layout            |
| Standalone plugin                      | 1             | `wp-content/plugins/<slug>` | `wordpress-plugin`                                                               | Configra plugin and theme presets |
| Standalone theme                       | 1             | `wp-content/themes/<slug>`  | `wordpress-theme`                                                                | Configra plugin and theme presets |
| Standalone theme and standalone plugin | 2             | Each child directory        | `wordpress-theme` and `wordpress-plugin`                                         | Configra plugin and theme presets |

Derive child paths from Devella's validated slugs.

Configra's `wordpress-site` preset already limits its checks to the site's own root files and the selected packages, so the WordPress core directory, uploads, logs, and third-party themes and plugins stay out of scope without extra exclusions. Devella adds only `wp-config-ddev.php` to `exclusions.add`, because DDEV manages that root file. Keep exclusions separate from Git ignore rules.

### File ownership

Devella and Configra both write some project files. Each tool edits only the keys it owns and merges without removing others.

| File            | Devella owns                                                                               | Configra owns                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `composer.json` | `roots/wordpress`, installer paths, the `roots/wordpress-core-installer` plugin permission | Tool packages in `require-dev`, tool scripts, the `dealerdirect/phpcodesniffer-composer-installer` plugin permission |
| `package.json`  | Name, version, and starter build scripts                                                   | Tool packages in `devDependencies`, tool scripts                                                                     |
| `.gitignore`    | WordPress, DDEV, and site entries                                                          | Tool cache and output entries, appended                                                                              |
| Tool configs    | None                                                                                       | All generated lint, format, and hook configuration                                                                   |
| `.vscode/`      | None (deferred)                                                                            | None (deferred)                                                                                                      |

When a lock file exists, Configra installs Composer tools with `composer update <its packages> --with-dependencies --minimal-changes`, so the existing WordPress core lock is preserved. Configra adds its own `allow-plugins` entry. Devella's Composer merge already keeps entries it doesn't own, so a rerun preserves it.

### Installer integration

1. Add a `src/install/tooling.js` stage after starter files, Git setup, and WordPress setup, before the completion messages. Running after WordPress means a tooling failure never blocks a working site.
2. Move opening the WordPress admin dashboard (`ddev launch wp-admin/`) from the WordPress stage to the end of the installer, after tooling and the completion messages.
3. Resolve Configra's installed entry from its npm `bin` mapping. Invoke it with `process.execPath` and the shared subprocess runner. Write the selections to a temporary JSON file in the system temp directory, pass `init --cwd <target> --config <file> --json --install`, and delete the file afterwards. The file never contains the administrator password.
4. Read the JSON response from stdout and treat stderr as progress and diagnostics. Check the response's `version` field (currently `1`) and fail clearly on any other value. Map Configra's exit codes: `1` for validation or execution failure, `2` for unresolved conflicts, and `130` for interruption.
5. Offer hook activation separately. Initialize Git at the repository root before passing `--install-hooks`, and include the `lefthook` tool in the selections, which Configra requires for hooks. A site and its site children share one hook configuration; each standalone child gets its own. Configure independent repositories in separate Configra runs.

### Preflight

Extend preflight so it fails before any project writes when tooling is enabled and a requirement is missing. Read the minimum versions from Configra once it reports them, as listed under [Configra dependencies](#configra-dependencies). Until then, keep them in one Devella constant:

- Node 24.15 or later and npm 11 or later.
- `git` when Git setup or hooks are enabled.
- PHP 7.4 or later and Composer 2.7 or later on the host when PHP tools are selected.
- An installed Configra version within the supported range.

### Reruns and failures

- On rerun, use `update` when the target has `.configra/config.json` and `init` otherwise. `init` stops when that file exists, so checking for it is the only state Devella reads.
- Report configuration conflicts, dependency failures, and hook failures separately. Devella does not pass `--on-conflict`, so conflicts stop the run with exit code `2`. Report the affected files from the JSON result; the user resolves them, then reruns.
- When WordPress succeeds and tooling fails, print the WordPress success and the tooling error, and exit with status 1.
- Retrying tooling is an ordinary rerun: continue the saved configuration, and the existing rerun safeguards skip completed WordPress work before the tooling stage runs again. No resume checkpoint is added.

### Configra dependencies

Devella's integration depends on these Configra changes. Gate each scope choice on the Configra version that ships what it needs.

| Need                                                                                          | Configra plan        | Status  |
| --------------------------------------------------------------------------------------------- | -------------------- | ------- |
| `wordpress-plugin` and `wordpress-theme` presets for standalone children                      | Next release, step 1 | Planned |
| `nested` layout for child-local tooling                                                       | Next release, step 2 | Planned |
| `exports` keeps `./package.json` and the schema paths; calling from another tool is supported | 0.1.0, milestone K   | Planned |
| Output `version` and config schema version bump on every breaking change during 0.x           | 0.1.0, decision      | Planned |
| Minimum Node, npm, PHP, and Composer versions reported by `configra --version --json`         | 0.1.0, milestone J   | Planned |
| A plain file name such as `wp-config-ddev.php` accepted in `exclusions.add`                   | 0.1.0, defect 7      | Planned |
| A consumer test for a Composer-installed core directory with `wp-content` at the root         | 0.1.0, milestone I   | Planned |

Until the presets and the nested layout ship, Devella supports the two site rows of the scope table.

### Node version

Devella v3 requires Node 24.15 or later to match Configra.

- Set `engines.node` to `>=24.15.0`.
- Drop Node 22.13 from the CI matrix.
- Update the README, CLI reference, and changelog.

### Testing

Unit tests, without Docker or Configra installed:

- Mapping settings and scope to Configra configuration for every row of the scope table.
- Command construction, temporary file creation, and cleanup.
- Parsing responses, rejecting unsupported `version` values, and classifying conflicts, dependency failures, and hook failures.
- Starter and Git stages with temporary directories, including reruns that preserve existing files and repositories.
- Settings migration from the deferred `devConfig` keys.
- Stage ordering, including the dashboard opening last and the exit status when tooling fails after WordPress succeeds.

Integration tests:

- Install the packed Devella and Configra packages together in `test:package` or a separate CI job.
- Verify site-only and site-with-children setups now, and standalone theme, standalone plugin, both standalone, and child-local tooling setups once Configra supports them. Confirm that files, dependencies, and hooks land at the selected boundaries.
- Exercise a rerun, a configuration conflict, and a dependency install failure. Confirm that WordPress and tooling outcomes are reported separately and that the WordPress core lock is unchanged.

### Delivery

Implement in reviewable stages with a commit after each:

1. Node 24.15 requirement.
2. Starter files.
3. Git setup.
4. Wizard settings and migration.
5. Tooling stage, preflight checks, and dashboard move.
6. Integration tests.
7. Documentation: update the CLI reference, architecture, README, and changelog.
