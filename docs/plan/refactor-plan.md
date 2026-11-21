# Integrate Configra with Devella

## Summary

Add a development tooling step to `devella install`. Devella provisions the DDEV site and the chosen starter theme or plugin. Configra generates editable configuration, declares and installs development dependencies, and activates Git hooks when requested.

Add `@cassidydc/configra` as a runtime dependency of Devella. Use Configra's CLI and versioned JSON interface so the same setup can run from Devella or directly from Configra.

## Configuration scope

Keep the existing Theme, Plugin, or Both choice for selecting what Devella scaffolds. Add a separate scope choice for where Configra sets up tooling.

| Devella scope                             | Configra target             | Configra project and layout                                                    |
| ----------------------------------------- | --------------------------- | ------------------------------------------------------------------------------ |
| Standalone plugin                         | `wp-content/plugins/<slug>` | `wordpress-plugin` with `single` layout                                        |
| Standalone theme                          | `wp-content/themes/<slug>`  | `wordpress-theme` with `single` layout                                         |
| Default site                              | Devella project root        | `wordpress-site` with `single` layout                                          |
| Site with selected theme, plugin, or both | Devella project root        | `wordpress-site` with `nested` layout and the selected child presets and paths |

Derive child paths from Devella's validated slugs. Give Configra package-local check exclusions so site-level linting and formatting can skip the configured WordPress core directory, uploads, logs, and downloaded themes and plugins. Keep those exclusions separate from Git ignore rules. In a nested setup, root-local checks exclude selected children and the aggregate command runs each child's checks once.

## Installer integration

1. Add a Configra step to the [installer workflow](../../src/install/run.js) after WordPress setup and starter files and manifests are ready. Place it before the installation completion messages. Devella currently creates custom directories and defers starter files and Git initialization. Wire in those steps for the choices that require them.
2. Resolve Configra's installed entry from its npm `bin` mapping. Invoke it with `process.execPath` and Devella's [subprocess runner](../../src/system/process.js). Write the Configra selections to a temporary JSON file and pass `init --cwd <target> --config <file> --json --install`. Use the JSON response for the summary and subprocess diagnostics for progress or errors.
3. Offer hook activation separately. Initialize Git at the chosen repository root before passing `--install-hooks`. A site and its selected children share one Git hook configuration. A standalone theme or plugin with its own repository gets its own hooks. Configure independent Git repositories in separate Configra runs.
4. On rerun, use `update` when Configra has saved state for the target. Report configuration conflicts, dependency failures, and hook failures separately. If tooling fails after WordPress is ready, retry the tooling stage against the existing project. Keep Composer dependency updates scoped to Configra's tools so they preserve Devella's existing WordPress core lock.

## Compatibility and verification

- Align the integrated release with Configra's Node 24+ requirement. Devella currently supports Node 22.13+ as well as Node 24+. If Devella retains Node 22 support, choose a compatible runtime strategy before enabling this integration on Node 22.
- Verify standalone theme, standalone plugin, site-only, and nested site setups with a theme, a plugin, and both. Confirm that files, dependencies, and hooks land at the selected boundaries.
- Test the installed npm packages together. Exercise a rerun, a config conflict, and a dependency install failure. Verify that Devella reports WordPress and tooling outcomes separately and that the WordPress core lock remains intact.
