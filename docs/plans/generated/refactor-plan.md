# Devella v3 refactor plan

This plan covers the v3 refactor in two parts: restructuring the CLI, then integrating Configra for development tooling.

## Part 1: Refactor the CLI around clear ownership and explicit state

### Summary

I would keep JavaScript and native ESM, simplify the directory structure, and separate terminal interaction from installation logic.

The biggest improvement would be removing hidden dependencies: today, shared helpers pull together argument parsing, command handlers, prompts, and mutable installation settings. Moving files alone would preserve that coupling.

The refactor would also fix confirmed defects: ignored header flags, successful exit codes for invalid commands, unvalidated saved settings, and missing debug-path handling.

### Proposed structure

```text
bin/
  devella.js                  # Executable wrapper and final error handling

src/
  cli/
    run.js                    # Parse, validate, and dispatch
    arguments.js
    definition.js             # Command/flag descriptions and aliases
    wizard.js
    ui/                       # Header, help, errors, styles, headings

  config/
    settings.js               # Field definitions, defaults, dependencies
    validation.js
    normalize.js
    store.js                  # Load, save, and back up configuration
    names.js                  # Name, slug, and namespace transformations

  install/
    run.js                    # Explicit installation sequence
    preflight.js
    filesystem.js
    composer.js
    ddev.js
    wordpress.js
    templates/                # Pure functions rendering generated files

  system/
    process.js                # Shared subprocess implementation
    paths.js                  # Project-relative path resolution

tests/
  cli/
  config/
  install/
  fixtures/

docs/
  cli.md
  architecture.md
  archive/                    # Shell implementation and old design notes
```

Remove the redundant `js/modules` nesting and broad `helpers`, `getters`, and `components/displays` categories. Use direct imports internally rather than barrel exports that obscure dependency cycles.

### Implementation changes

#### CLI and execution boundaries

- Introduce an import-safe `runCli(argv, dependencies)` function. Only the executable wrapper reads process arguments, sets the exit code, and handles uncaught failures.
- Parse `process.argv.slice(2)` and normalize aliases once. Preserve all existing command and flag spellings, including `-nc` and `-nh`.
- Validate arguments first; then resolve informational actions in this order: help, version, debug, installation. No arguments displays help.
- Fix header suppression and return nonzero status for invalid arguments or installation failures. Treat explicit wizard exit and Ctrl+C as cancellation.
- Keep command descriptions separate from executable handlers so displaying help does not load the installer.

#### Settings and wizard

- Replace the mutable `installationConfig` singleton with a settings object returned by the wizard and passed explicitly to installation functions.
- Keep defaults, validators, and field dependencies independent of terminal styling and Enquirer.
- Validate reused values as well as new answers. Reprompt for invalid known fields; reject malformed JSON or invalid section shapes clearly.
- Retain the configuration filename, section names, numbered backups, and password omission. Preserve unknown and deferred keys when saving, but exclude them from execution.
- Hide inactive Git, toolset, and VS Code prompts. Keep working options, and correct descriptions that promise files the installer does not create.
- Normalize optional settings before execution: disabled logging produces no log directory and sets `WP_DEBUG_LOG` to false.
- Resolve project paths centrally, reject traversal outside the project, and escape values for their output format.

#### Installation and external commands

- Keep a straightforward sequence: collect settings → confirm → preflight → save settings → prepare files and Composer → configure/start DDEV → configure WordPress.
- Pass `{ rootDir, settings, runCommand, reporter }` into installation stages. Preserve sequential execution where later steps depend on earlier ones.
- Consolidate streamed, captured, and silent subprocess execution into one implementation with explicit `cwd`, exit status, and signal handling. Distinguish expected unsuccessful probes from missing executables and infrastructure failures.
- Check DDEV, Composer, and Docker before changing project files.
- Separate Composer execution from filesystem generation. Merge required Composer settings without dropping unrelated fields.
- Replace line-based YAML editing with the `yaml` document API, which supports editing comments and blank lines. Modify only installer-managed settings and hooks, retaining unrelated configuration. [YAML documentation](https://eemeli.org/yaml/)
- Make template functions accept their inputs directly; generate JSON through serialization rather than string interpolation.

#### Safe reruns

- Detect installed WordPress before running core installation. Run destructive default-content cleanup only when this invocation installs WordPress.
- Preserve existing user files. If an existing bootstrap file conflicts with the selected core location, stop with an actionable explanation before modifying the installation.
- Prevent duplicate hooks, upload directories, and homepages. Preserve an existing front page and active theme; install the default theme as a fallback without replacing an existing active theme.
- Apply repeatable supported settings without resetting administrator credentials. Do not add automatic rollback of external operations.

### Validation and delivery

- Add tests with Node’s built-in test runner covering argument aliases and precedence, header suppression, exit codes, cancellation, and import safety.
- Test saved-settings validation, conditional fields, password exclusion, backup numbering, disabled debugging, and path containment.
- Use temporary directories and a fake command runner to verify fresh installs, partial installs, reruns, preserved files, and failure propagation without requiring Docker.
- Test YAML fixtures with custom hooks, comments, inline collections, CRLF, and repeated execution.
- Run lint, formatting checks, and tests in CI on Node 22.13+ and Node 24. Correct ESLint’s browser globals to Node globals.
- Update package entry points and published-file declarations; verify the packed CLI launches outside the checkout.
- Rewrite the README for the Node CLI and archive historical instructions. Remove the unused spinner dependency.
- Implement in reviewable stages—tests, module restructuring, reliability fixes, documentation/packaging—with a Git commit after each completed stage.

### Assumptions

- Preserve the package name, `devella` executable, existing aliases, and saved configuration format.
- Retain JavaScript with JSDoc at key boundaries; introduce no build step or framework.
- Defer unfinished features and hide their prompts, as selected.
- Support safe reruns without adding resume checkpoints, a new public library API, or automatic rollback.

## Part 2: Integrate Configra with Devella

### Summary

Add a development tooling step to `devella install`. Devella provisions the DDEV site and the chosen starter theme or plugin. Configra generates editable configuration, declares and installs development dependencies, and activates Git hooks when requested.

Add `@cassidydc/configra` as a runtime dependency of Devella. Use Configra's CLI and versioned JSON interface so the same setup can run from Devella or directly from Configra.

### Configuration scope

Keep the existing Theme, Plugin, or Both choice for selecting what Devella scaffolds. Add a separate scope choice for where Configra sets up tooling.

| Devella scope                             | Configra target             | Configra project and layout                                                    |
| ----------------------------------------- | --------------------------- | ------------------------------------------------------------------------------ |
| Standalone plugin                         | `wp-content/plugins/<slug>` | `wordpress-plugin` with `single` layout                                        |
| Standalone theme                          | `wp-content/themes/<slug>`  | `wordpress-theme` with `single` layout                                         |
| Default site                              | Devella project root        | `wordpress-site` with `single` layout                                          |
| Site with selected theme, plugin, or both | Devella project root        | `wordpress-site` with `nested` layout and the selected child presets and paths |

Derive child paths from Devella's validated slugs. Give Configra package-local check exclusions so site-level linting and formatting can skip the configured WordPress core directory, uploads, logs, and downloaded themes and plugins. Keep those exclusions separate from Git ignore rules. In a nested setup, root-local checks exclude selected children and the aggregate command runs each child's checks once.

### Installer integration

1. Add a Configra step to the [installer workflow](../../../src/install/run.js) after WordPress setup and starter files and manifests are ready. Place it before the installation completion messages. Devella currently creates custom directories and defers starter files and Git initialization. Wire in those steps for the choices that require them.
2. Resolve Configra's installed entry from its npm `bin` mapping. Invoke it with `process.execPath` and Devella's [subprocess runner](../../../src/system/process.js). Write the Configra selections to a temporary JSON file and pass `init --cwd <target> --config <file> --json --install`. Use the JSON response for the summary and subprocess diagnostics for progress or errors.
3. Offer hook activation separately. Initialize Git at the chosen repository root before passing `--install-hooks`. A site and its selected children share one Git hook configuration. A standalone theme or plugin with its own repository gets its own hooks. Configure independent Git repositories in separate Configra runs.
4. On rerun, use `update` when Configra has saved state for the target. Report configuration conflicts, dependency failures, and hook failures separately. If tooling fails after WordPress is ready, retry the tooling stage against the existing project. Keep Composer dependency updates scoped to Configra's tools so they preserve Devella's existing WordPress core lock.

### Compatibility and verification

- Align the integrated release with Configra's Node 24+ requirement. Devella currently supports Node 22.13+ as well as Node 24+. If Devella retains Node 22 support, choose a compatible runtime strategy before enabling this integration on Node 22.
- Verify standalone theme, standalone plugin, site-only, and nested site setups with a theme, a plugin, and both. Confirm that files, dependencies, and hooks land at the selected boundaries.
- Test the installed npm packages together. Exercise a rerun, a config conflict, and a dependency install failure. Verify that Devella reports WordPress and tooling outcomes separately and that the WordPress core lock remains intact.
