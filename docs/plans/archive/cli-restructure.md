# Devella v3 CLI restructure

**Status:** Complete. This was Part 1 of the v3 refactor plan; Part 2 was the [Configra integration plan](configra-integration-plan.md), and the [v3 release plan](../generated/v3-release-plan.md) finishes the work. The [architecture](../../references/generated/architecture.md) and [CLI reference](../../references/generated/cli.md) describe the result, and [changes](../../references/generated/changes.md) summarizes its user-visible effects. Those documents are the source of truth; this plan records the goals and decisions.

## Goals

- Keep JavaScript and native ESM with JSDoc at key boundaries; add no build step or framework.
- Remove hidden dependencies between argument parsing, command handlers, prompts, and mutable installation settings, rather than only moving files.
- Fix ignored header flags, successful exit codes for invalid commands, unvalidated saved settings, and missing debug-path handling.

## Resulting structure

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
  plans/generated/            # The Configra integration plan
  plans/archive/              # This plan
  archive/                    # Shell implementation and old design notes
```

## Decisions

- `runCli(argv, dependencies)` is import-safe. Only `bin/devella.js` reads process arguments and sets the exit code.
- Arguments are validated before dispatch, then resolved as help, version, debug, installation. Command metadata never loads the installer.
- The wizard returns a settings object that is passed explicitly to every stage as `{ rootDir, settings, runCommand, reporter }`. There is no mutable settings singleton.
- Reused saved values are validated like new answers. Unknown and deferred keys are preserved on save but excluded from execution. The password is never saved.
- The installation order is: Docker check → wizard → confirm → save settings → preflight → files and Composer → DDEV → WordPress. Settings are saved before preflight so answers survive a failed requirement check; preflight itself performs no other project writes.
- One subprocess runner handles streamed, captured, and silent output with explicit `cwd`, exit status, and signal handling.
- DDEV YAML is edited through the `yaml` document API; Composer settings are merged without dropping unrelated fields.
- Reruns detect installed WordPress, preserve user files and content, and avoid duplicate hooks, upload directories, and homepages. There are no resume checkpoints and no automatic rollback of external operations.
- The package and executable were renamed to `devella` during the refactor, and the saved settings file became `devella-config.json`. Configurations saved under the previous filename are not read. Command aliases and the settings structure are unchanged.
