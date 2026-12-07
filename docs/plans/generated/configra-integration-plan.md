# Devella Configra integration plan

This is the working plan for integrating Configra into `devella install`. It continues the v3 refactor, whose first part, the [CLI restructure](../archive/cli-restructure.md), is complete. Stages 1–4 of this plan are done, and the [architecture document](../../references/generated/architecture.md) and the [CLI reference](../../references/generated/cli.md) describe what they built. The rest of this plan covers stages 5–7. Work through it under its [execution rules](#execution-rules), and record each decision under [Decisions](#decisions) in the commit that makes it.

**Status:** Stages 1–4 are done. Stage 5 starts when the owner says to. On 2026-12-08 the owner moved Configra's next-release steps into its 0.1.0, where they are the "features before the release" of Configra's release plan. Its features steps 1 and 2a add what stage 5 builds on: the plugin and theme presets, the minimum versions in the version document, a decision for each conflict, and the `nested` layout. Step 1 landed on 2026-12-08 at Configra's commit `c508362`, and this plan was checked against its code there. Step 2a is still open. Stage 5's steps 1 to 5 need nothing more from Configra, and only its last step, child-local tooling, waits for step 2a. Stage 6 is a required launch gate in Configra's step 12, before its milestone M. Stage 7 follows Configra's release.

## Summary

Add development tooling to `devella install`. Devella provisions the DDEV site, the selected theme and plugin starters, and the site's Git repository. Configra generates editable tooling configuration, declares and installs development dependencies, and activates Git hooks when requested.

Add `@cassidydc/configra` as a runtime dependency pinned to the tilde range `~0.1.0`. Configra commits to shipping breaking changes to its flags, JSON output, config schema, diagnostic codes, and exit codes only in minor releases during 0.x, so a patch release is always safe to pick up. Declare it only after Configra 0.1.0 is published: `npm ci` and `npm run test:package` install from the registry and would fail on an unpublished package. Call Configra through its CLI and versioned JSON interface so the same setup can run from Devella or directly from Configra.

## What stages 1–4 built

The [architecture document](../../references/generated/architecture.md#installation-stages) describes each of these. They need no Configra.

- **Node and test scripts.** Node.js 24.15 or later, checked at the start of `install`, and the `npm run test:install` and `npm run test:vm` scripts.
- **Settings.** The `git` and `tooling` sections of the saved configuration. The Git question is asked. The tooling questions are marked `hidden` until stage 5.
- **Starters.** Starter files for a custom theme and plugin, PHP 8.4 for new DDEV projects, and JSON writes that keep a file's layout.
- **Git.** The site repository, Devella's marked block in `.gitignore`, and a saved configuration without the administrator's username and email.
- **Preflight.** PHP 8.4 or later on the host, DDEV 1.24.0 or later, and Git 2.0 or later when Git setup or hooks are on.
- **Activation.** A fresh install activates the custom theme and plugin, including ones whose directories already held files.

The parts of the Git stage that wait for Configra's plugin and theme presets are under [Standalone children](#standalone-children). Stage 5 builds them.

## Terminology

- **Target:** the directory a Configra run works in, passed as `--cwd`. It's the site's project root, or a standalone child's directory.
- **Child:** a custom theme or plugin directory created by Devella inside `wp-content`.
- **Standalone child:** a child with its own Git repository. It still lives inside the site; only its repository and tooling are independent of the site root. Configra rejects it as a package of the site in either layout, so it gets its tooling from its own Configra run with the `wordpress-plugin` or `wordpress-theme` preset. Those presets give it PHPStan with the WordPress stubs only. They don't scan the site's other plugins and themes, because a standalone repository's CI doesn't have them, so a standalone child can't see sibling code in analysis.
- **Site child:** a child tracked by the site repository and checked by the site's tooling. In Configra's default layout, the site's root tooling checks it as a selected package. Its PHPStan setup scans the site's other plugins and themes for symbols and reports findings only in the selected packages. The scan reads `.configra/phpstan-scan.php`, which lists whichever content directories exist when PHPStan runs, so adding or removing a child doesn't make the generated files drift. In Configra's `nested` layout, a site child gets its own child-local tooling instead, which scans its siblings the same way. It must still be tracked by the site repository, because the shared Git hooks can only route staged files inside one repository.

## Installation order

The installer runs these steps today, and the WordPress stage opens the admin dashboard:

Docker check → wizard → confirm → save settings → preflight → files and Composer → starters → Git → DDEV → WordPress.

Stage 5 extends the end of the sequence to:

WordPress → tooling → completion messages → admin dashboard.

## Remaining structure

New and changed paths in stages 5–7:

```text
src/
  config/
    settings.js               # Tooling questions shown, with the standalone and child-local scope choices
  install/
    run.js                    # Tooling stage; dashboard opens last; Configra availability from the resolver
    tooling.js                # New: selections, merge, Configra runs, conflict prompts, reporting, and the Prettier pass
    git.js                    # A repository for each standalone child, and the site's ignore entries for them
    preflight.js              # Configra's contract and minimum versions when tooling is on
    integrations/
      composer.js             # Continue past an outdated lock that the tooling stage repairs
      wordpress.js            # The dashboard launch moves out
  system/
    process.js                # JSON capture mode
    versions.js               # Configra's minimums come from its version document
scripts/
  test-vm.js                  # Configra input as a checkout or a tarball, and the contract test
  test-install.js             # Tooling acceptance checks for each scope
  capture-fixtures.js         # New: records Configra responses from the packed CLI, inside the VM script only
tests/
  fixtures/configra/          # Captured responses and schema copies, with their Configra commit
  fixtures/schema.js          # New: validator for the JSON Schema keywords Configra's schemas use
  install/                    # Tooling and runner tests
```

## Wizard settings

The saved configuration already has the `git` and `tooling` sections. These questions follow the theme and plugin questions, in this order:

| Setting                  | Question                                           | Default | Shown when                                         | State                |
| ------------------------ | -------------------------------------------------- | ------- | -------------------------------------------------- | -------------------- |
| `git.enabled`            | Initialize Git repositories?                       | Yes     | A target can be initialized                        | Asked                |
| `tooling.enabled`        | Set up development tooling with Configra?          | Yes     | Configra can be found                              | Hidden until stage 5 |
| `tooling.scope`          | Where should tooling be configured?                | Site    | Tooling enabled and more than one choice applies   | Hidden until stage 5 |
| `tooling.hooks`          | Activate Git hooks for linting and formatting?     | Yes     | Tooling enabled and each target will be a Git root | Hidden until stage 5 |
| `tooling.commitMessages` | How should the commit-message hook check subjects? | Plain   | Hooks on                                           | Hidden until stage 5 |

Stage 5 removes the `hidden` mark from the tooling fields. Their conditions already read the installer's environment: the Git lookup, and whether Configra can be found.

Tooling is offered for a site without children too; it then covers Git hooks, commit-message checks, and formatting of the site's root files.

Scope choices depend on which custom theme and plugin directories the user chose to create. Configra has the presets for the standalone choices since its features step 1, and adds the layout for child-local tooling in step 2a:

- **Site:** the default. Site children are checked by the site's root tooling.
- **Site with child-local tooling:** each site child gets its own tooling through Configra's `nested` layout. Offered when the site has a child. Site stays the default.
- **Standalone theme, standalone plugin, or both:** each chosen child gets its own Git repository and its own Configra run with the theme or plugin preset. Offered for the children the user chose to create.

The hint for the scope question explains the trade-off: site tooling's PHPStan sees sibling plugins and themes, while standalone tooling sees only the WordPress stubs. For a site without children, Site is the only choice and the scope question is skipped.

Hooks need each target to be the root of a Git repository. That is true when Devella initializes it, and also when the user declines initialization but the target is already a repository root. It is not true for a site inside a larger repository, which Devella doesn't initialize, so the hooks question is skipped there.

Activating hooks also turns on Configra's commit-message check, so the wizard asks how it should behave and passes the answer as `commitMessages` in the selections:

- **Plain:** the default. A sentence-style subject of at most 72 characters, with no type prefix such as `feat:` and no trailing period.
- **Conventional:** a Conventional Commits subject.
- **Off:** no commit-message check.

When hooks are off, the question is skipped and Devella passes no `commitMessages` value, which leaves Configra's default: `plain` while `lefthook` is in the tool list, and `off` otherwise.

Show the tooling questions only when Devella can find Configra. Until stage 7 declares the dependency, Configra is found only inside the VM script, which installs a packed Configra beside Devella, so a default install on the branch still works without it. After stage 7 it's always found. When it isn't found, skip the tooling stage and its preflight checks.

Changing a setting on rerun:

- Turning tooling off skips the tooling stage. Existing tooling files stay in place.
- Changing the scope between Site and child-local tooling changes the `layout` in the site's saved selections, as [Child-local tooling](#child-local-tooling) describes.
- Changing to a standalone scope sets up the new target, as [Standalone children](#standalone-children) describes.

## Configuration scope

Keep the existing project type and custom directory questions for selecting what Devella scaffolds. The tooling scope selects where Configra runs.

| Devella scope                          | Configra runs | Target                      | Configra project and layout                                                     | Configra 0.1.0    |
| -------------------------------------- | ------------- | --------------------------- | ------------------------------------------------------------------------------- | ----------------- |
| Site without children                  | 1             | Devella project root        | `wordpress-site`, default layout, with no packages                              | Done at `956a780` |
| Site with a theme, a plugin, or both   | 1             | Devella project root        | `wordpress-site`, default layout, with each child listed in `packages`          | Done at `956a780` |
| Site with child-local tooling          | 1             | Devella project root        | `wordpress-site` with `layout: nested` and the selected child presets and paths | Features step 2a  |
| Standalone plugin                      | 1             | `wp-content/plugins/<slug>` | `wordpress-plugin`                                                              | Done at `c508362` |
| Standalone theme                       | 1             | `wp-content/themes/<slug>`  | `wordpress-theme`                                                               | Done at `c508362` |
| Standalone theme and standalone plugin | 2             | Each child directory        | `wordpress-theme` and `wordpress-plugin`                                        | Done at `c508362` |

Derive child paths from Devella's validated slugs. Stage 5 builds the two site rows first, then the standalone rows, then child-local tooling.

Devella always passes the target's `project` in the selections, so Configra's own detection isn't involved. Configra takes a target for a site when it holds `wp-includes` or a root `wp-config.php`, and otherwise for a plugin or a theme when a PHP file at its root has a `Plugin Name` header or its `style.css` has a `Theme Name` header. It uses that only to suggest a preset when none is given.

### Children left out

Configra rejects a site package that is its own Git repository, with `SELECTION_PACKAGE_OUTSIDE_PROJECT`, and one that is a symbolic link, such as a repository linked into `wp-content/plugins/`, with `SELECTION_PACKAGE_SYMLINK`, because it doesn't follow links out of the project. Both layouts reject a child with its own repository: a nested child must be tracked by the site's repository, because the shared Git hooks can only route staged files inside one repository.

Before a run with the Site or the child-local scope, check each child for a `.git` entry and whether its directory is a symbolic link. Leave such a child out of the site's tooling, with a notice that explains why, and continue with the rest. For a child with its own repository, the notice says to choose a standalone scope, which sets it up as its own project with the plugin or theme preset. For a linked child, it says to run Configra in the repository the link points to. If that leaves no children, use the configuration for a site without children.

### A site without children

Pass no `languages` or tool override. Configra keeps the PHP tools in its saved list, leaves them out of the generated setup while no package gives them anything to check, and reports a `SELECTION_TOOL_NOTHING_TO_CHECK` warning for each one. They switch back on when a package is added.

Those warnings are expected, so leave them out of Devella's output. Print one line of Devella's own in their place, which says that the PHP checks start once the site has a custom theme or plugin, so the user knows why `npm run lint` has no PHP checks.

### Packages and prefixes

Pass each child's namespace or function prefix to Configra as the package's `prefix`, and its slug as the `textDomain`, under `wordpress.packages[<path>]` in the selections. PHPCS then checks the prefix Devella generated, not one Configra guesses from the directory name.

Configra writes the prefix unchanged into the WordPress coding standard's `prefixes` setting. It's unverified that the standard accepts both of Devella's forms as written: a function prefix that ends with an underscore, such as `my_plugin_`, and a namespace, such as `CassidyDC\MyPlugin`. The starters themselves have never been through the generated checks either. So before the mapping is built, stage 5 runs Configra in the Ubuntu VM on a site that holds both starters in both naming styles, and confirms that the generated `lint` and `format:check` pass. It does the same for each starter as a standalone project with its preset. The site in the `nested` layout gets the same check once Configra's features step 2a lands, before child-local tooling is built. When one fails, fix the starter templates, or normalize the prefix form in the mapping, for example by dropping the trailing underscore.

The plugin and theme presets take the same two fields under `wordpress.packages` with the path `.`, which stands for the project root. Where a nested child takes them is read from Configra's config schema once its features step 2a lands.

Configra reads `Requires PHP` and `Requires at least` from each package's header to set the PHP and WordPress targets of the generated checks. It reads them only while its saved selections leave `php.targetVersion` and `wordpress.minimumVersion` unset, so after `init` the saved values stay fixed. That is why the starter warning about an older DDEV PHP says to change `php.targetVersion` in `.configra/config.json` when the user lowers the header.

### What the checks cover

The `wordpress-site` preset already leaves the root PHP files, the configured core directory (default `wordpress/`), uploads, logs, and third-party themes and plugins out of every check, so Devella passes no exclusions. When packages are selected, its PHP, ESLint, Stylelint, and markdownlint checks and hooks cover only those packages. With no packages, ESLint, Stylelint, and markdownlint check the root files instead, and only the PHP tools have nothing to check. Prettier's check and its pre-commit hook also cover the root files that match `*.{js,mjs,cjs,ts,mts,cts,json,md,yml,yaml}`.

### Standalone children

Configra's features step 1 landed at `c508362`, so stage 5 can build these. Record each detail it settles under [Decisions](#decisions).

- The Git stage runs `git init` in each standalone child. A standalone child gets its own repository even when the site already has one, and the Git question is asked for it even when the site sits inside a larger repository.
- The site's `.gitignore` block ignores each standalone child's directory, so the site repository doesn't treat it as an embedded repository. The block changes when a child becomes standalone.
- A site and its site children share one hook configuration. Each standalone child gets its own, in its own Configra run.
- When a child moves from Site to standalone, Devella removes it from the site's Configra selections through the merged `update` described under [Merging Devella's changes](#merging-devellas-changes), because Devella owns the package entries it created. The removal is required: Configra rejects a selected package that is its own Git repository, so the site's `update` would otherwise fail. The rest of the old target's Configra setup stays in place, with a warning. Moving or removing it is not supported in the first version.
- The scope table doesn't cover a mixed setup, such as a standalone theme beside a plugin that stays a site child. It needs one site run without the standalone child and one run for that child.
- Each standalone child is a target of its own. Its Configra run uses `--cwd` with the child's directory and the `wordpress-plugin` or `wordpress-theme` preset, and everything under [Reruns and failures](#reruns-and-failures) applies to it separately. The site root gets no Configra run in a standalone scope.
- A standalone child's selections hold its prefix and text domain under `wordpress.packages` with the path `.`, and no `packages` list, which those presets reject with `SELECTION_PACKAGES_UNSUPPORTED`. Devella passes both values, so Configra doesn't take the text domain from the header or suggest a prefix from the directory's name.
- The presets check the whole child directory, as Configra's `node` preset checks a project, and Configra records a Git repository nested inside the child in its own `repositories` list. Devella leaves that list alone.
- One detail is open: how the Git question reads when the site can't be initialized but a standalone child can.

### Child-local tooling

Stage 5 builds this last, once Configra's features step 2a has landed. Configra's plan describes the layout, and none of it is in Configra's code yet, so settle the details against its config schema then and record each under [Decisions](#decisions).

- One Configra run at the site root, with `layout: nested` in the selections and each site child as a child project with its path and the `wordpress-plugin` or `wordpress-theme` preset. Configra's fresh setups default to the single layout, so the Site scope passes no layout.
- Each child owns its entry files, its `.configra/` folder, its manifests, and its scripts. Its checks run from the site root through the aggregate `lint` script and from the child's own directory. The site and its children still share one hook configuration at the site root.
- A child must be tracked by the site's repository, so the checks under [Children left out](#children-left-out) apply.
- Devella owns the `layout` field of the saved selections when the scope answer changes between Site and child-local tooling, and changes it through the merged `update` described under [Merging Devella's changes](#merging-devellas-changes). Configra keeps the selections across the switch, saves each child's overrides for a switch back, and previews the child tooling it removes under its conflict rules.
- If Configra's owner cuts features step 2a from 0.1.0, this scope leaves stages 5 and 6 with it and waits for the Configra release that ships the layout.

## File ownership

Devella and Configra both write some project files. Each tool edits only the keys it owns and merges without removing others.

| File                                  | Devella owns                                                                               | Configra owns                                                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Root `composer.json`                  | `roots/wordpress`, installer paths, the `roots/wordpress-core-installer` plugin permission | The fields it tracks: tool packages in `require-dev`, tool scripts, the `dealerdirect/phpcodesniffer-composer-installer` permission |
| Root `package.json`                   | Nothing; Configra creates it                                                               | The fields it tracks, including `engines.node`, tool packages, and scripts                                                          |
| Child manifests                       | The files Devella creates, such as name, version, and build scripts                        | The tool packages and scripts it adds, tracked field by field                                                                       |
| `.gitignore`                          | The site entries in its marked block                                                       | Its own tool lines, including `*.configra-tmp` for the temporary files a killed run leaves                                          |
| `.gitattributes`                      | None                                                                                       | One line-ending rule, `* text=auto eol=lf`                                                                                          |
| `.configra/`                          | None                                                                                       | Every file; Configra rewrites them when selections change                                                                           |
| Tool entry files (`eslint.config.js`) | The project owns them after Configra creates them once to load its `.configra/` file       | Only the first creation                                                                                                             |
| `.vscode/`                            | None                                                                                       | Settings and recommendations, when its VS Code option is selected                                                                   |

Devella writes a child `package.json` or `composer.json` only when it adds something to it, such as build scripts. Configra creates the manifests it needs.
Configra plans its VS Code option for 0.1.0, in its features step 4. Devella's first tooling version doesn't select it. A user can turn it on through Configra, and Devella's merge keeps it.

When Configra adds or changes its Composer tools, it runs `composer update <its packages> --with-dependencies --minimal-changes`, which leaves the WordPress core lock alone. On other runs it installs from the lock or skips Composer, as [Installing](#installing) describes. Configra adds its own `allow-plugins` entry. Devella's Composer merge keeps entries it doesn't own, so a rerun preserves it.

### Formatting the root files

Configra's `wordpress-site` preset formats the root JSON and YAML files with the WordPress Prettier config, which uses tabs. That includes `composer.json`, `devella-config.json`, and `wp-cli.yml`. Devella already writes its JSON files only when their content changes, in the file's own layout, so it and the project's Prettier don't reformat each other.

A fresh site would still fail its own checks. Configra's pre-commit hook runs `prettier --check` on those root files, and Devella creates them with two-space indentation. After every successful tooling run, format the root files Devella writes, `composer.json`, `devella-config.json`, and `wp-cli.yml`, with the project's own Prettier, so they match whatever formatting the project uses.

- Resolve Prettier's entry from the target's `node_modules/prettier/package.json` and run it with `process.execPath` and `--write` on those files, the way Devella runs Configra. The shared runner never uses a shell, so `npx` wouldn't work on Windows.
- Run it after the `tooling.applied` record is written, so that write is formatted too.
- Skip the pass without a warning when `prettier` isn't in Configra's saved tool list or isn't installed in the target. Warn and continue only when Prettier runs and fails.
- Keep `devella-config.json` free of arrays, including in the `tooling.applied` record. Devella writes arrays one element per line, and Prettier joins short ones, so a save that the pass doesn't follow, such as one before a failed tooling run, would fail the pre-commit check.
- The pass belongs to a target at the site root. A standalone child's run formats nothing, because Devella's root files sit outside it.

## Installer integration

1. Add a `src/install/tooling.js` stage after WordPress setup and before the completion messages. Running after WordPress means a tooling failure never blocks a working site.
2. Move opening the WordPress admin dashboard (`ddev launch wp-admin/`) from the WordPress stage to the end of the installer, after tooling and the completion messages. When tooling fails, don't open it.
3. Resolve Configra's installed entry through `@cassidydc/configra/package.json` and its `bin` field. Invoke it with `process.execPath` and the shared subprocess runner. Configra's `exports` map resolves only `package.json` and the three schema subpaths, so never import a file under `@cassidydc/configra/dist/`, which fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`. Make the resolver an injectable dependency of the tooling stage, like `runCommand`, so unit tests can replace it and the VM script can point it at a packed Configra before publication. Never link Configra into the development Mac's checkout: that would make real Configra runs happen on the Mac, which the [execution rules](#execution-rules) keep in the VMs. The runner needs one addition: a mode for `--json` runs that captures stdout without echoing it and streams stderr live, so the user sees npm and Composer progress but never the JSON document.
4. On the first run for a target, write the selections to a temporary JSON file in the system temp directory, pass `init --cwd <target> --config <file> --json --install`, and delete the file afterwards. The file is a Configra config document: it carries the config schema `version`, currently `1`, the `project`, and only fields from Configra's published config schema, `@cassidydc/configra/schemas/config.v1.json`. It leaves out `$schema`, which Configra writes itself and which keeps pointing at the file's path on unpkg, `dist/schemas/config.v1.json`. It never contains the administrator password. After `init`, Configra's saved `.configra/config.json` is the source of truth for tooling selections.
5. Read the result of each `--json` run:
   - Read the one JSON document from stdout. stderr carries only npm and Composer progress.
   - Check the response's `version` field, currently `1`, and fail clearly on any other value. Treat stdout that doesn't parse as one JSON document as a tooling failure, and show stderr. An unexpected failure inside Configra still prints one document, with an `INTERNAL_ERROR` diagnostic and exit code 1, which is an ordinary tooling failure.
   - Match diagnostics by their `code`, never by their message, and never match the wording of a conflict or change reason. Configra's README lists every code, and only the codes are part of its contract.
   - Print each diagnostic's severity, message, and path after every run, whatever the outcome. With `--json`, Configra's warnings and errors arrive only in the response's `diagnostics` list. Two groups are left out: the expected `SELECTION_TOOL_NOTHING_TO_CHECK` warnings for [a site without children](#a-site-without-children), and the three errors that [conflict handling](#conflicts) acts on, whose messages name Configra flags the user never passes.
   - Classify the outcome from the document's fields: `status` and `conflicts` for configuration conflicts, and `phases` for the rest. A failed `install` phase names its `manager`, `npm` or `composer`, and a failed `activate-hooks` phase is a hook failure.
   - Check the diagnostics for `STATE_VERSION_NEWER` before reading the exit code. Configra exits with 1 for it, but Devella treats it as tooling it leaves alone, as [Tooling that Devella leaves alone](#tooling-that-devella-leaves-alone) describes, not as a failure.
   - Otherwise, map the exit codes: `1` for a validation or execution failure, `2` for unresolved conflicts, and `130` for an interruption. Devella never passes `--exit-code`, so the drift code `3` doesn't occur.
6. Offer hook activation separately. Pass `--install-hooks` only when the target is a Git repository root, which the Git stage ensures or the user already had. Activation needs the `lefthook` tool, which is one of Configra's default tools. On an `update`, check that the saved tool list still includes it, and skip activation with a notice when the user removed it.
7. After every successful tooling run, format the root files Devella writes, as [Formatting the root files](#formatting-the-root-files) describes.

## Preflight

Preflight already fails before any project write when PHP is older than 8.4, DDEV is older than 1.24.0, or, with Git setup or hooks on, Git is older than 2.0. When tooling is enabled and Configra is found, stage 5 adds:

- The bundled Configra's contract: run `configra --version --json` and reject an output `version` other than `1`, or a document without `minimums`, before calling `init` or `update`.
- Configra's minimum versions, from that document's `minimums` object. It's a required field since Configra's features step 1, with `node`, `npm`, `php`, `composer`, and `git`, each a full version such as `24.15.0`, and the document's `version` is still `1`. Compare the detected versions with it: Node.js and npm on every run, PHP and Composer when PHP tools are selected, because Configra needs those two only for the PHP tools, and Git when Git setup or hooks are on. Preflight already checks that `composer --version` succeeds; compare its version too.

Devella's own checks already cover three of the five. Its Node.js and Git minimums equal Configra's, 24.15.0 and 2.0.0, and its host PHP check on every run is above Configra's PHP 7.4.0. Comparing with the document as well means a later Configra that raises one fails here with a clear message, not in the tooling stage.

Devella keeps no copy of Configra's minimums. `src/system/versions.js` keeps the Node.js and Git minimums that Devella's own checks use when Configra isn't found, and loses its npm, PHP, and Composer entries, which only mirrored Configra's.

## Reruns and failures

### Choosing `init` or `update`

- Use `update` when the target has `.configra/config.json` and `init` otherwise, because `init` stops when that file exists.
- `.configra/config.json` is the only Configra file Devella reads. It never reads `.configra/state.json`.
- Devella reads that file before it runs Configra, to check it and to merge its own changes. When the file isn't valid JSON or isn't an object, that is a tooling failure: name the file, say to fix or delete it, and say to rerun. Don't run Configra.

### Tooling that Devella leaves alone

In three cases, skip the tooling stage with a notice and leave every file alone. The install doesn't fail: print the completion messages, open the dashboard, exit with 0, and leave the `tooling.applied` record unchanged. Devella checks the first two itself before it runs Configra. The third comes from Configra's response.

- The saved config's `project` isn't the preset Devella would use for the target. The notice names the preset.
- The saved config's `version` isn't `1`. Devella's merge understands only version 1, and a higher version means a newer Configra wrote the file. The notice names the version.
- `.configra/state.json` was written by a newer Configra release than the bundled one. Configra stops with the `STATE_VERSION_NEWER` error and writes nothing, because an older release would otherwise write its older files back. The notice names the version and says to upgrade Devella or run Configra directly.

### The applied record

- After each successful tooling run, record the tooling-relevant settings under `tooling.applied` in Devella's saved configuration, keyed by the target's project-relative path, such as `.` or `wp-content/plugins/<slug>`. `devella-config.json` is committed, so an absolute path wouldn't match on a collaborator's checkout, and Devella would treat every child as new. They are the scope, the children with their prefix and text domain, and the commit-message mode. The next run compares against them to detect a change.
- Store the children as an object keyed by path, not as an array, as [Formatting the root files](#formatting-the-root-files) explains.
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
- The `layout`, when the scope answer changes between Site and child-local tooling.

Devella never edits the saved `languages` or `tools` lists. Configra keeps the PHP tools in them and switches them off and on itself as packages go and come.

Keep everything else: packages and settings the user added through Configra, and fields Configra maintains itself. Those include the saved conflict decisions, which [conflict handling](#conflicts) relies on, and the `repositories` list, which Configra keeps for Node.js projects and leaves empty for a WordPress site. Read the file with a byte-order mark if it has one, and keep the mark, the indentation, and the line endings when writing the merged copy, as Configra does.

### Conflicts

Devella does not pass `--on-conflict`, so a run with undecided conflicts stops before it writes, with exit code `2`. The JSON result lists each conflict with its `id`, `path`, `kind`, `message`, and the `options` it can be settled with, `retain` and `replace`. A conflict without a `decision` in the result is undecided.

Devella asks about each one itself and passes the answers back with `--decision <id>=<action>`, which Configra adds in its features step 1. The flag can be repeated, and the action is `retain` or `replace`.

- In a terminal, show each undecided conflict's path and message, and ask what to do with it. Offer the actions in its `options`, as keeping the project's content or replacing it with Configra's, and a choice to stop and decide later.
- Then run the same `init` or `update` command again, with the same selections file and flags, plus one `--decision` for each answer. Keep the selections file until that run ends. Pass each decision as one argument: the runner uses no shell, so an ID needs no quoting, and Configra splits the value at its last `=`, because an ID can hold one.
- Read that run's result like any other. In the one run, Configra saves each `retain` in `.configra/config.json`, writes the replaced content, installs, and activates the hooks. Later runs then have no undecided conflicts.
- Pass decisions only for the conflicts the last result listed as undecided, because a `--decision` outranks `--on-conflict`, which outranks a saved `retain`.
- A decision for a conflict the run doesn't raise stops it before writing with `PLAN_DECISION_UNKNOWN`, and an action the conflict's `options` don't include stops it with `PLAN_DECISION_NOT_OFFERED`. Both exit with 1, so look for the two codes before treating the exit code as a failure. Every conflict offers both actions at `c508362`, so the second code can't occur yet.
- Devella runs the two commands back to back, so either code, or a new undecided conflict in the second result, means the project changed in between. Plan again: run the command without decisions and ask about the conflicts it reports. When that run finds no conflict left, it simply completes. When the second attempt ends the same way as the first, treat it as a tooling failure.
- A malformed value or an ID passed twice is `ARG_INVALID_VALUE`. Devella builds each value from one conflict in the result, so that would be a bug in Devella, and it's reported as a tooling failure.
- When the user chooses to stop, or outside a terminal, print the rerun instruction and exit with 1, as [Reporting and retrying](#reporting-and-retrying) describes. The instruction says to rerun `devella install` in a terminal, which reaches the same conflicts and asks again. Ctrl+C at one of the prompts is an interruption like any other during tooling, and exits with 130.
- Don't print a Configra command for a conflict. The selections file is gone by then, and a plain `update` reads Configra's saved config without Devella's pending changes, so it wouldn't reach the same conflict. After a conflict on `init`, `.configra/config.json` doesn't exist yet, so `update` would fail with `UPDATE_CONFIG_MISSING`.
- Show a conflict's `message` as Configra wrote it, and decide nothing from its wording. Code reads only the `id`, the `options`, and whether a `decision` is set.
- Leave three diagnostics out of Devella's output, because their messages tell the user to pass Configra flags: `APPLY_CONFLICTS_UNRESOLVED`, which every run with undecided conflicts reports, `PLAN_DECISION_UNKNOWN`, and `PLAN_DECISION_NOT_OFFERED`. Devella's prompts and its rerun instruction take their place.

Devella doesn't hand the terminal to Configra to settle conflicts, so the runner needs no mode that passes the terminal through, and the tests need no pseudo-terminal. Configra's terminal prompts for a flag run stay part of its caller contract, and Devella doesn't use them.

### Dependency failures

Configra writes `composer.json` before installing, so a failed Composer install leaves the new PHP tools missing from `composer.lock`. On the next run, Devella's own Composer stage runs `composer install`, which stops with exit code 4 because the lock is out of date. Left alone, that would block a working site before the tooling stage could repair the lock.

- When Configra reports a dependency failure, say which manager failed, `npm` or `composer`, and say to rerun `devella install`. Print no Configra command.
- In the Composer stage, when `composer install` exits with 4, warn and continue if all of these hold: the project has `.configra/config.json`, the WordPress core directory already holds WordPress, tooling is enabled, and Configra is found. The warning says that `composer.lock` is out of date with `composer.json`, and that the tooling stage updates it when a tooling install didn't finish.
- The tooling stage's `update --install` then runs Configra's scoped `composer update`, which adds the tools to the lock without changing the locked WordPress version.
- In every other case, exit code 4 fails the Composer stage as before.
- Devella doesn't repair the lock itself, because that would mean deciding which Composer packages belong to Configra. It also can't tell whether an unfinished tooling install or the user's own edit made the lock stale. When it was the user's edit, the warning repeats on each run until they update the lock.

### Reporting and retrying

- Report configuration conflicts, dependency failures, and hook failures separately.
- When WordPress succeeds and tooling fails, print the WordPress success, the tooling error, the site URL, and `ddev launch` as the way to open the site. Skip the final "all finished" message, don't open the admin dashboard, and exit with status 1. An interruption during tooling still exits with 130.
- After any tooling failure, retrying is an ordinary rerun: continue the saved configuration, and the existing rerun safeguards skip completed WordPress work before the tooling stage runs again.
- No resume checkpoint is added.

## Configra dependencies

Aligned with Configra at commit `c508362`, its `refactor` branch after features step 1. Update this line at each sync with Configra's plans.

Devella's integration depends on these Configra changes. A "features step" is a step under "Features before the release" in Configra's `dev/docs/plans/generated/release-plan.md`, and they all ship in 0.1.0. Devella doesn't detect features at runtime, so every scope choice that stages 5 and 6 build relies on the pinned `~0.1.0` having what it needs. Configra's owner can cut a features step from 0.1.0, as its "Scope cut" decision allows. The Devella feature that needs it then leaves stages 5 and 6, and a later Devella release enables it by raising the Configra range.

| Need                                                                                                                                                                                                                                                | Configra plan                                           | Status  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------- |
| Devella's stage 6 is a required launch gate, which only the owner can waive: Configra packs its release candidate and runs Devella's `npm run test:vm` with the tarball's path                                                                      | 0.1.0, features step 12 and the "Devella gate" decision | Planned |
| Configra 0.1.0 published to npm                                                                                                                                                                                                                     | 0.1.0, milestone M                                      | Planned |
| `exports` keeps `./package.json` and the schema subpaths `./schemas/config.v1.json`, `./schemas/output.v1.json`, and `./schemas/version.v1.json`, the README lists what a caller may rely on, and a caller smoke test makes the calls Devella makes | 0.1.0, milestone K                                      | Done    |
| Breaking changes to flags, JSON output, the config schema, diagnostic codes, and exit codes ship only in minor releases                                                                                                                             | 0.1.0, decision                                         | Done    |
| Output `version` and config schema version bump on every breaking change during 0.x, and Configra reads the previous config version or rejects it with a migration message                                                                          | 0.1.0, decision                                         | Done    |
| JSON error documents instead of stack traces for unexpected errors, and a separate `version.v1.json` schema for `--version --json`                                                                                                                  | 0.1.0, defect 4                                         | Done    |
| A tool with nothing to check is kept in the saved list, left out of the generated setup, and reported with a `SELECTION_TOOL_NOTHING_TO_CHECK` warning                                                                                              | 0.1.0, defect 35                                        | Done    |
| `--install` is safe to repeat                                                                                                                                                                                                                       | 0.1.0, defect 34                                        | Done    |
| A state written by a newer release stops with the `STATE_VERSION_NEWER` error and writes nothing                                                                                                                                                    | 0.1.0, defect 8                                         | Done    |
| Saved conflict decisions are respected on the next run                                                                                                                                                                                              | 0.1.0, defects 1 and 2, milestones C and K              | Done    |
| Scenario tests for Devella's site layout, with and without packages, run with the selections and `.gitignore` Devella generates and its root files in their formatted state                                                                         | 0.1.0, milestone C                                      | Behind  |
| `wordpress-plugin` and `wordpress-theme` presets for standalone children                                                                                                                                                                            | 0.1.0, features step 1                                  | Done    |
| A required `minimums` object in the `configra --version --json` document, with `node`, `npm`, `php`, `composer`, and `git` as full versions, and the document's `version` still `1`                                                                 | 0.1.0, features step 1                                  | Done    |
| `--decision <id>=<action>`, which can be repeated, for a decision on each conflict from a `--json` caller, with `PLAN_DECISION_UNKNOWN` and `PLAN_DECISION_NOT_OFFERED` stopping the run before it writes                                           | 0.1.0, features step 1                                  | Done    |
| `nested` layout for child-local tooling, with each child tracked by the site's repository                                                                                                                                                           | 0.1.0, features step 2a                                 | Planned |
| VS Code settings and recommendations, which Devella's first tooling version doesn't select                                                                                                                                                          | 0.1.0, features step 4                                  | Planned |

Notes on these dependencies:

- The Done statuses up to the scenario tests were checked against Configra's code at `956a780`. Defects 1, 2, 4, 8, 34, and 35 changed behavior that Devella relies on, and all of them are fixed there. The three rows from features step 1 were checked against its code and tests at `c508362`. That step added to the flags, the presets, discovery, the header reading, and the schemas, and changed none of the code behind the earlier rows. The remaining Planned rows were checked against Configra's release plan, and none of them is in its code yet.
- Two of Devella's earlier workarounds were removed because Configra fixed the problems on its side: installing from the lock files on unchanged reruns (defect 34), and passing `languages` without `php` for a site without children (defect 35). Both fixes are in Configra's code, so the workarounds stay removed.
- A contract problem that stage 6 finds after Configra publishes would need a minor Configra release, which Devella's `~0.1.0` range doesn't pick up. That is why stage 6 is a required gate before Configra's release, and Configra's plan records it as its "Devella gate" decision.
- The gate's run includes a site Devella creates, with WordPress core installed by Composer in `wordpress/` and `wp-content` at the root, and a standalone plugin and a standalone theme that each have their own Git repository and hooks. Stage 6's full installs cover both.
- Configra has no `prepack` script, so `npm pack` ships whatever `dist/` its checkout holds. The tarball for the gate has to come from a fresh build of the release candidate, which is Configra's to ensure.
- Configra's features steps 1 and 2a change the version and output documents. Step 1 has landed, and step 2a hasn't. Devella captures its fixtures once for the site and standalone scopes, and again after step 2a lands.
- Configra 0.1.0 is staged with `npm stage publish --provenance` and published when the owner approves it, so it may appear on npm a little after its GitHub release. Stage 7 waits until `npm view @cassidydc/configra@0.1.0` finds it.
- Configra's scenarios copy the selections file, the `.gitignore` rules, and the formatted root files Devella generates. When any of them changes, the scenarios in Configra need the same change. As of `c508362` they're behind stages 3 and 4, which Configra's agent was told on 2026-12-08, and its release plan has no step that updates them: the `.gitignore` is now a marked block that lists themes before plugins and ignores `/wp-content/logs/`, the starters are real files with a `Requires at least` header, the prefixes are `my_plugin_` or a namespace, `commitMessages` is the wizard's answer, which defaults to `plain`, and `devella-config.json` has Devella's real sections.
- A configurable PHP command, such as `ddev php`, is in Configra's next-release plan under "Add only when needed". Devella doesn't depend on it.

## Testing

Where each group of tests runs, under the [execution rules](#execution-rules):

| Tests                                                                                                    | Where                |
| -------------------------------------------------------------------------------------------------------- | -------------------- |
| Unit tests, linting, and formatting checks, which install nothing                                        | The development Mac  |
| `npm run test:package` and the stage 6 contract test, which need no Docker                               | Both Tart VMs        |
| Full installs through `npm run test:install`, with Docker, DDEV, WordPress, and Configra, for each scope | The Ubuntu VM        |
| Full installs through `npm run test:install` without the tooling stage, until stage 7                    | The Mac's own Docker |
| The stubbed check that the admin dashboard opens                                                         | The Ubuntu VM        |

### Unit tests

These use a fake command runner instead of running Configra. The tests of stages 1–4 already exist.

- Mapping settings and scope to Configra configuration for every row of the scope table, including no `languages` or tool override for a site without children, the `commitMessages` answer, each child's prefix and text domain, the `nested` layout with each child's preset and path, the plugin and theme presets for standalone children with their prefix and text domain under the path `.` and no `packages` list, and a child with its own Git repository or a symbolically linked child left out of the Site and child-local scopes with its notice. Validate every generated selections file against Configra's config schema.
- Command construction for `init` and `update`, temporary file creation, and cleanup. Cover `--install` passed on every run, `update` without `--config` when tooling-relevant settings didn't change, and with merged selections when they did. In the merge, cover adding and removing a child with the saved `languages` and `tools` lists left alone, the `layout` changed when the scope moves between Site and child-local tooling, a user-set line width, a user-added package, and fields Configra maintains itself, including saved conflict decisions, surviving, and every child added when a saved config exists without a `tooling.applied` record.
- A `.configra/config.json` that isn't valid JSON or isn't an object: a tooling failure that names the file, with Configra not run.
- The three cases Devella leaves alone, which are another preset, a config `version` other than 1, and Configra's `STATE_VERSION_NEWER` error with exit code 1: each skipped with its notice, every file untouched, the install finishing with exit 0, and the `tooling.applied` record unchanged.
- The runner: a `--json` run capturing stdout without echoing it while streaming stderr.
- The tooling questions shown when Configra is found, and the questions hidden and the tooling stage and its preflight checks skipped when it isn't. The scope choices offered for a site with no child, one child, and both, and the scope question skipped when Site is the only choice.
- The standalone scopes' Git setup: a repository in each standalone child, the site's `.gitignore` entry for it, and a rerun that changes the scope, including a child that moved to standalone removed from the site's selections.
- Diagnostics: every diagnostic in a response printed with its severity, message, and path, on success and on failure. For a site without children, the expected `SELECTION_TOOL_NOTHING_TO_CHECK` warnings left out and Devella's one line printed in their place.
- Conflict handling for `init` and `update`: a prompt for each undecided conflict that offers only the actions in its `options`, the same command run again with the same selections file and one `--decision` for each answer, an ID that holds `=` passed unchanged, and planning again once after `PLAN_DECISION_UNKNOWN`, `PLAN_DECISION_NOT_OFFERED`, or a new undecided conflict, with the two codes recognized although the run exits with 1, and a tooling failure the second time. Cover the three handled diagnostics left out of the output, the instruction to rerun Devella with exit 1 when the user stops or outside a terminal, and exit 130 after an interrupt at a prompt.
- Dependency failures: the failed manager named with the instruction to rerun Devella and no Configra command, and the Composer stage continuing past exit code 4 with its warning only when a saved Configra config exists, WordPress core is in place, tooling is enabled, and Configra is found, and failing as before otherwise.
- Preflight: each detected version compared with the `minimums` in the version document, with PHP and Composer compared only when PHP tools are selected, and a document with an unexpected `version` or without `minimums` rejected.
- Parsing responses, rejecting unsupported `version` values and output that isn't JSON, treating an `INTERNAL_ERROR` document as a tooling failure, and classifying conflicts from `status` and `conflicts`, and dependency and hook failures from `phases`.
- The formatting pass: the root files Devella writes formatted after every successful tooling run, with Prettier run from the target's `node_modules` without `npx`, the pass skipped without a warning when Prettier isn't selected or installed, and a warning when Prettier fails. `devella-config.json` holds no arrays after the `tooling.applied` record is written.
- Reruns that turn tooling off.
- The `tooling.applied` record: keyed by project-relative paths, written per target after tooling succeeds, kept after a failure, never prompted for, and never creating a numbered backup. Cover a child removed in a run that fails and still removed from the selections on the next run.
- Two drift checks. Every slug Devella's validation accepts passes Configra's package-path rule of letters, digits, spaces, `.`, `_`, and `-`. Devella's own Node.js and Git minimums equal `minimums.node` and `minimums.git` in the captured version document, compared as versions.
- Stage ordering, including the dashboard opening last, the dashboard staying closed and the final message skipped when tooling fails, exit 1 when tooling fails after WordPress succeeds, and exit 130 when tooling is interrupted after WordPress succeeds.

### Fixtures and schemas

- Capture the fake responses from real runs of the packed Configra with `scripts/capture-fixtures.js`, and note the Configra commit they came from, so none is written by hand. The capture runs Configra for real, so it runs only inside `npm run test:vm`, as [The VM script](#the-vm-script) describes. Capture them twice in stage 5: at its third step, from a Configra that has features step 1, and again at its last step, after features step 2a lands, because that step changes the output documents. After the second capture, fix whatever the changed documents break before building child-local tooling.
- Validate them against Configra's published schemas: `output.v1.json` for `init` and `update` responses, and `version.v1.json` for `--version --json`. Until the dependency is declared, use a copy of the schemas under `tests/fixtures/configra/` that notes the same commit. Afterwards, import them from the installed package by their subpaths, `@cassidydc/configra/schemas/<file>`.
- Validate with a small validator in `tests/fixtures/schema.js`, so stage 5 adds no dependency. It supports only the keywords Configra's schemas use, which at `956a780` are `type`, `enum`, `const`, `properties`, `patternProperties`, `additionalProperties`, `required`, `items`, `anyOf`, `minimum`, `maximum`, and `pattern`. It fails on any other keyword except the annotations `$schema`, `$id`, `title`, and `description`, so a schema that gains a keyword fails the test instead of passing unchecked. Check the list again at the capture.

### Integration tests

These install packages, so they never run on the Mac outside the full-install exception.

- Stage 6 has two layers, and both use the Configra that the VM script is given:
  - **Contract test, both VMs, no Docker.** Call Devella's tooling stage from the installed package on a prepared site directory that holds `wp-config.php`, the root files Devella writes, and a starter theme and plugin. Run it for every row of the scope table. Exercise `init`, an unchanged rerun, a conflict on `init` and on `update` settled through the stage's injectable prompt with a mix of `retain` and `replace`, and a dependency failure followed by a successful rerun. Cause the dependency failure by pointing npm at an address nothing answers on for that run, through `npm_config_registry`, and Composer at a repository that can't be reached, so the failure stays inside the test's site directory. The test imports `src/install/tooling.js` from the installed package by its path, which works because Devella's `package.json` has no `exports` map. If one is added later, it must also expose a test entry for this.
  - **Full installs with tooling, Ubuntu VM.** Run `devella install` end to end through `npm run test:install`, once for each of three scopes: Site with both starters, a standalone theme and plugin, and child-local tooling. The first two are what Configra's launch gate names.
- Build and pack both repositories, install both tarballs in a clean consumer project, and invoke Configra through the installed Devella package. This exercises Configra's `exports`, `bin`, schemas, and shipped assets while either package can still change. A CI job that checks out both repositories is optional. After publication, keep a smoke test that installs both packages from the registry, in the VM script and in `check.yml`, which already runs `test:package` on a standard runner.
- Verify every row of the scope table in the contract test, and confirm that files, dependencies, and hooks land at the selected boundaries.
- Fresh-install acceptance: `npm run lint` and `npm run format:check` pass at the site root with both starters, one in each naming style, and a first commit of every file goes through the activated hooks, without the user changing anything. The same holds inside each standalone child, in its own repository, and for child-local tooling, from the site root and from each child's directory.
- Confirm that an unchanged rerun, which passes `--install`, leaves `composer.lock` and `package-lock.json` unchanged.
- Exercise a rerun, a configuration conflict on `init` and on `update`, and a Composer install failure followed by a rerun of `devella install`. Confirm that WordPress and tooling outcomes are reported separately, that the rerun continues past the outdated lock and adds the tools to `composer.lock`, and that the locked WordPress version is unchanged.

## Execution rules

The owner set these rules on 2026-12-01. Configra's plan carries the same rules as of its commit `0348f40`.

### Start and pacing

- Don't start any stage until the owner says to.
- Once started, work through the stages continuously, without stopping for review. Stop only for a blocker that needs the owner's decision and would take a lot of work to undo if the guess were wrong. Otherwise decide, record the decision under [Decisions](#decisions) in the same commit, and continue.
- Stage 5's steps 1 to 5 need only Configra's features step 1, which landed at `c508362`. Its step 6 waits for features step 2a. If that hasn't landed on Configra's `refactor` branch when step 5 is done, stop and tell the owner.
- When stage 6 passes, stop and tell the owner, because Configra's step 12 runs it next as a launch gate, and stage 7 waits for the release that follows. Waiting for Configra isn't a decision to make alone.
- Don't publish to npm. Hand the release to the owner.

### Local checks before every push

- On the development Mac, run only the checks that install nothing: `npm test`, `npm run check`, `npm run lint:docs`, and `npm run lint:scripts`.
- Run everything that installs packages and runs their code in Tart VMs, never on the Mac. That covers `npm run test:package`, the packed-tarball integration tests, and any real run of Configra, which installs npm and Composer packages in its target.
- Use a fresh macOS Tart VM and a fresh Ubuntu Tart VM for each run, and delete both afterwards.
- Run anything that controls a desktop or needs a real interactive terminal in a Tart VM too. Devella has one such case, the admin dashboard opening in a browser, and a stub automates it, as [The VM script](#the-vm-script) describes.
- Push only when these checks pass.

### Full installs with Docker and DDEV

- A macOS Tart VM can't run Docker, because macOS guests have no nested virtualization. An Ubuntu Tart VM can.
- Run the full-install tests, with Docker, DDEV, WordPress, and Configra, in the Ubuntu VM.
- Also run them on the development Mac's own Docker, to cover macOS. This is the one exception the owner approved to keeping installs off the Mac. Use a throwaway project directory and a DDEV project name with a random suffix, so it can't collide with a real project. Afterwards, even when a test fails, run `ddev delete --omit-snapshot --yes` on that project and remove the directory.
- Until stage 7, Configra isn't in the Mac's checkout, so the Mac's full install runs without the tooling stage. The contract test in the macOS VM covers the tooling stage on macOS.
- In the macOS VM, run only the package and tarball tests that need no Docker.
- Never control the desktop on the Mac.
- Run full installs with `npm run test:install`. It installs into a throwaway directory with a randomly named DDEV project and cleans both up, even when a test fails. The VM script runs it in the Ubuntu VM. Run it on the Mac too, under the approved exception, as part of the checks before every push.

### The VM script

`npm run test:vm` exists since stage 1, and the [architecture document](../../references/generated/architecture.md#validation) describes what it installs and runs. These rules stand:

- The machine has other projects' VMs: `avendary-test`, `muxary-sequoia`, `muxary-tahoe`, and `statumo-test`. Never start, change, or delete a VM the script didn't create.
  - Name each clone with a unique prefix, `devella-test-` followed by a random suffix, which differs from the `configra-test-` names Configra's script uses.
  - Delete only the clones this run created, by their exact names, even when a test fails or the run is interrupted. Never list or delete VMs by pattern.
- Apple's virtualization framework runs at most two macOS guests at once. Before cloning, check how many macOS VMs are running, and when the limit is reached, for example by another project's VMs or Configra's script, stop with a message that says so instead of failing partway.
- Don't run it while Configra's own `npm run test:vm` is running, because both together exceed the development Mac's memory.
- Copy the working tree without `node_modules`, and run `npm ci` inside each VM, because packages installed on the Mac don't carry over.
- An environment variable makes the tests fail, not skip, when `php` or `composer` is missing, so a failed install can't pass unnoticed.
- Tart 2.42.0 is installed. The base images on the machine are `ghcr.io/cirruslabs/macos-sequoia-base`, `ghcr.io/cirruslabs/macos-tahoe-base`, and `ghcr.io/cirruslabs/ubuntu:24.04`, which stage 1 pulled.

Stages 5 and 6 add:

- **Configra as an input, in two forms.** Accept an optional `--configra <path>`, beside the optional `macos` or `ubuntu`. The path is Configra's checkout when it's a directory, and a packed Configra tarball when it's a file.
  - **A checkout,** for Devella's own stages. On the Mac, the script only reads it: it records the commit at its `HEAD` and archives the committed files with `git archive`, so nothing is built and no file changes in Configra's checkout. Inside each VM, it unpacks the archive, runs `npm ci`, `npm run build`, and `npm pack` there, and installs the resulting tarball beside the packed Devella. Configra has no `prepack` script, so packing without building would ship whatever `dist/` the checkout happened to hold.
  - **A tarball,** for Configra's launch gate. Configra's step 12 packs its release candidate and runs `npm run test:vm -- --configra <tarball>` in Devella's checkout. The script copies the file into each VM and installs it unchanged beside the packed Devella, so the gate tests the file that will be published. It prints the tarball's version and SHA-256, because a tarball doesn't carry its commit. For the same reason this form never captures fixtures.
  - Verify the tarball form with a tarball that a checkout run built inside a VM and the script copied out, because nothing builds Configra on the Mac.
  - After Configra 0.1.0 is published, the script also accepts a version, which it packs from the registry inside the VM.
- **Fixture capture.** With a Configra checkout given, run `scripts/capture-fixtures.js` in the Ubuntu VM. The share is read-only, so the script reads the captured files out of the guest and writes them into `tests/fixtures/configra/` on the Mac for the commit. It accepts only files that parse as JSON.
- **The stage 6 layers.** With Configra given in either form, run the contract test in both VMs and the full installs with tooling in the Ubuntu VM.
- **The gate run.** Configra's agent runs the gate from Devella's checkout at the commit where stage 6 passed. The rules above hold for that run too: it creates and deletes only its own `devella-test-` clones, and it doesn't run while Configra's own `npm run test:vm` is running.

The one check that would need a person is already automated: a stub replaces `xdg-open` and `BROWSER` in the Ubuntu VM and records the URL it receives, and the full install checks that `ddev launch` opened `wp-admin/`.

### Dependencies and the lock file

- Agents never install packages on the Mac: no `npm ci`, and no `npm install` that writes `node_modules`.
- Stage 5 adds no dependency. Its schema tests use the validator in `tests/fixtures/schema.js`.
- When a dependency must change, as in stage 7, regenerate the lock with `npm install --package-lock-only --ignore-scripts`. It writes `package.json` and `package-lock.json` without creating `node_modules` or running a script, so it installs nothing on the Mac. `npm ci` in the VMs then proves the lock.
- After that, the Mac's `node_modules` is behind the lock until someone installs there. Stage 7 stops and asks the owner before that happens, as its entry under [Delivery](#delivery) says.

### GitHub Actions

- Keep `check.yml` as a second check after the local one. The repository is public and the workflow uses a standard runner, so GitHub doesn't bill for it. Don't add larger runners.
- The cross-repository integration test runs locally in the VMs. A CI job for it is optional.

## Delivery

Implement in reviewable stages with a commit after each. Stages 5 and 6 land before Configra 0.1.0 is published, and stage 6 is a required launch gate for that release. CI stays green because `package.json` doesn't declare Configra until stage 7. Update `CHANGELOG.md`, the CLI reference, the architecture document, and the summary of changes in `changes.md` in the stage that changes the behavior they describe.

Check a stage off, and add a dated line under it, in the commit that completes it. A stage is done when its "Done when" conditions hold and the [local checks](#local-checks-before-every-push) pass.

1. [x] **Node and test scripts.** Node 24.15 requirement, including the check at the start of `install` and the CI matrix, and the `npm run test:vm` and `npm run test:install` scripts, listed in `AGENTS.md`.
   - Done on 2026-12-07. `npm run test:vm` passed in both VMs on Node 24.15.0, and `npm run test:install` passed in the Ubuntu VM and on the Mac, each with a forced failure that left no DDEV project or directory behind.
2. [x] **Wizard settings.** Wizard settings and validation, with the new prompts hidden.
   - Done on 2026-12-07.
3. [x] **Starters.** Starter files, the DDEV `php_version` setting with its DDEV 1.24 preflight check, and formatting-preserving JSON writes.
   - Done on 2026-12-07.
4. [x] **Git.** Git setup with its Git 2.0 preflight check, which turned on the Git question, and saving `devella-config.json` without the administrator's username and email.
   - Done on 2026-12-07. Configra hadn't reached its milestone J then, so the stages stopped here. It passed milestone L later that day, at `956a780`.
5. [ ] **Tooling stage.** Tooling stage for every scope, the runner's JSON capture mode, preflight checks, Devella's conflict prompts, the Prettier formatting pass, the Composer stage's handling of an outdated lock, and the dashboard move, with Configra found through the injectable resolver and no dependency entry yet. It turns on the tooling questions, which show only when Configra can be found. In order, with a commit after each step:
   1. Give the VM script its Configra input in both forms, as [The VM script](#the-vm-script) describes. This step needs nothing new from Configra.
   2. Run the generated checks on both starters in both naming styles for the Site scope and the standalone scopes, as [Packages and prefixes](#packages-and-prefixes) describes, and fix what fails before building the mapping. Steps 2 to 5 need only Configra's features step 1, which has landed.
   3. Add the capture script and capture the fixtures.
   4. Build the stage and its unit tests for the two site rows of the scope table.
   5. Add the standalone scopes, as [Standalone children](#standalone-children) describes.
   6. Once Configra's features step 2a has landed on its `refactor` branch: capture the fixtures again and fix what the changed documents break, run the generated checks on both starters in the `nested` layout, and add child-local tooling, as [Child-local tooling](#child-local-tooling) describes.
   - Done when: the generated `lint` and `format:check` pass on both starters in both naming styles under every scope, the fixtures come from the stage's last capture, the "Aligned with Configra" line under [Configra dependencies](#configra-dependencies) names that commit, every unit test under [Testing](#testing) passes against those fixtures, and the questions stay hidden when Configra can't be found.
6. [ ] **Integration tests.** Integration tests against packed tarballs of both packages, in two layers, run inside the VM script with Configra as an input.
   - Done when: the fixtures and the "Aligned with Configra" line match the Configra commit the stage tests, the contract test passes in both VMs for every row of the scope table, including conflicts settled through Devella's prompts, the full installs with tooling pass in the Ubuntu VM for the Site scope, the standalone theme and plugin, and child-local tooling, including the fresh-install acceptance, the unchanged rerun, and the Composer failure with its rerun, a run with a tarball as the input passes too, and the full install without tooling still passes on the Mac.
   - Then stop and tell the owner that Configra's step 12 can run this stage as its launch gate, with the commit to run it from and the command, `npm run test:vm -- --configra <tarball>`.
7. [ ] **Dependency and release handoff.** After Configra 0.1.0 is published, which `npm view @cassidydc/configra@0.1.0` confirms: add `@cassidydc/configra` at `~0.1.0` to `dependencies` with the lock regenerated as [Dependencies and the lock file](#dependencies-and-the-lock-file) describes, read the schemas from the installed package instead of the fixture copy, add the registry smoke test to the VM script and `check.yml`, and update the README for the tooling setup.
   - Before anything installs Configra on the Mac, stop and ask the owner two things. First, whether to run `npm ci` on the Mac, which the unit tests that read the installed Configra need there. Second, whether the Mac's full-install exception covers a real Configra run, which installs npm and Composer packages in the throwaway site. Until the owner answers, those tests and the full install with tooling run only in the VMs and CI.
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
- **Configra tarball.** Before 0.1.0, the VM script takes a Configra tarball path, produced with `npm pack` in Configra's repository. Configra is never linked into the Mac's checkout. The first sentence was replaced on 2026-12-08 by **Configra build** below.
- **CI.** Keep `check.yml` on a standard runner as a second check. The repository is public, so it isn't billed. Don't add larger runners, and keep a CI job for the cross-repository test optional.

Recorded on 2026-12-07 during the stages.

- **Hidden questions.** A settings field marked `hidden` is never asked, validated, or executed. Stage 4 removes the mark from `git.enabled`, and stage 5 from the tooling fields. While the scope question is skipped, normalization sets `tooling.scope` to Site when tooling is on.
- **Conditions read active answers.** A question's condition and default read only answers that are active in this run, the same view normalization builds, so the wizard and the installer can't disagree, and a stale saved answer can't open a question. This also fixes stale custom theme or plugin answers asking their follow-up questions after the project type changed.
- **VM image tag.** `ghcr.io/cirruslabs/ubuntu:24.04` exists: the registry served its manifest on 2026-12-07, and the pull resolved it to `sha256:9e9d40768b0ebc54a2f63077bfd248c69c9f9bf0246539aa3d8668f5d0b35723`.
- **VMs one at a time.** `npm run test:vm` runs the macOS VM and then the Ubuntu VM, not both at once. The development Mac has 16 GB of memory, and a macOS guest, an Ubuntu guest running Docker, and Configra's VMs together exceed it. Its Ubuntu VM gets 8 GB for Docker. The VM script otherwise follows Configra's: a packed working tree shared read-only, `tart exec` through the guest agent, and deletion by exact name.
- **Unit test pattern.** `npm test` runs `node --test "tests/**/*.test.js"`. Node's default pattern also matches `test-*.js`, which would run `scripts/test-vm.js` and `scripts/test-install.js` as unit tests, so both scripts also refuse to run under the test runner.
- **Full-install driver.** `npm run test:install` calls `runCli` with scripted wizard answers and the real subprocess runner, instead of typing into a terminal, and fails on any question the saved configuration should have answered. It runs a fresh install and a rerun. On the Mac it records `ddev launch` without opening a browser. In the Ubuntu VM, where `DEVELLA_TEST_BROWSER_LOG` names the stub's log, it runs `ddev launch` for real and checks that the stub received `wp-admin/`. `--force-failure` stops the install after `ddev start`, so cleanup runs against a real DDEV project.
- **CI's latest Node.** `check.yml` tests `24.15.0` and `latest`, which `actions/setup-node` resolves to the newest release.
- **Lock file engines.** The root `engines` entry in `package-lock.json` was edited by hand, because regenerating the lock would install packages on the Mac. **Lock file** below sets the method for later changes.
- **Starter content.** A theme starter is a classic theme with `style.css`, a complete `index.php` page that doesn't need `header.php`, and `functions.php`, which enqueues the stylesheet. A plugin starter is `<slug>.php` with an `init` hook. Both name their function with the namespace or the function prefix, and use the slug as the text domain and a `My_Theme`-style `@package` tag. A directory counts as new when it's empty, because the files stage has just created it. Starter files are created exclusively, so a rerun of Devella's own starter keeps its files and says that no starter files were added.
- **Missing `php_version`.** An existing `.ddev/config.yaml` without `php_version` is treated as below 8.4, so its starters warn and aren't activated, because the PHP DDEV defaults to can't be read from the file.
- **Activation order.** The WordPress stage activates the custom theme before the default theme step, which then installs the default theme without activating it when a theme is active. The DDEV stage returns the configuration's PHP version for the starter check. **Activation on a fresh install** below widened what is activated.
- **JSON layout.** The indentation of the first indented line of an existing JSON file, its line ending, and its final newline are kept when Devella rewrites it. A single-line or new file gets two spaces.
- **`.gitignore` block.** Devella's site entries live between `# Devella: site entries` and `# End of Devella's site entries`. Devella rewrites only that block, so a child added later or removed updates it, and Configra's lines after it stay. An entry the user already has elsewhere in the file is left out of the block, except a negation such as `!/wp-content/themes/<slug>/`, which only works after the rule it reopens. The block is appended to an existing file. Standalone child entries arrive with the standalone scopes.
- **Where `.gitignore` is written.** The Git stage writes it when the project is a repository root, including one the user already had, and when it is inside a larger repository. It writes nothing when the user declined Git and no repository exists.
- **Git lookup.** `findGitRoot` in `src/install/git.js` lands in stage 2, because the wizard's conditions need it. The installer runs it before the wizard and passes the result in with Configra's availability, which stays `false` until stage 5 adds the resolver.

Recorded on 2026-12-08 when Configra's 0.1.0 changes were checked against its code at `956a780`.

- **Configra 0.1.0 changes.** Configra's summary of its 0.1.0 changes for callers was checked against its README, `src/diagnostics.ts`, and the schemas in its `dist/schemas/`. Devella's code doesn't call Configra yet, so only this plan changed, apart from the byte-order mark below. The tooling stage leaves out a symbolically linked child like a child with its own repository, treats `INTERNAL_ERROR` as a tooling failure, matches diagnostics by code only, and keeps the `repositories` field in a merge. Devella never added the workarounds that Configra's summary says can go: it doesn't clear `npm_config_package`, never adds or removes the PHP tools itself, and passes no exclusions. The removed codes `SELECTION_TOOL_UNAVAILABLE` and `SELECTION_PHP_NEEDS_PACKAGE` appear nowhere in Devella.
- **Byte-order mark.** Devella reads `composer.json`, `composer.lock`, and `devella-config.json` with a leading byte-order mark, and keeps the mark when it rewrites one, as Configra does with the files both tools write. The tooling stage's merge of `.configra/config.json` uses the same JSON helpers.

Recorded on 2026-12-08 after a review of this plan against Devella's code and Configra at `956a780`. The owner approved every change.

- **Configra's release waits for stage 6.** Devella's tests against Configra's packed tarball were meant to gate Configra's first release, and Configra's launch gates ran without them. A contract fix after 0.1.0 would need a minor Configra release, which Devella's `~0.1.0` range doesn't pick up. So Configra's milestone M waits until stage 6 passes.
- **Configra build.** The VM script takes the path of Configra's checkout, not a tarball. It archives the committed files there and builds and packs them inside the VM, because Configra has no `prepack` script and building on the Mac would rewrite Configra's `dist/`.
- **Mac full install.** Until stage 7, the Mac's full install runs without the tooling stage, because Configra isn't in the Mac's checkout. Whether the Mac exception covers a real Configra run is the owner's to decide at stage 7.
- **Lock file.** Stage 5 adds no dependency: its schema tests use a small validator in the test fixtures. A dependency change regenerates the lock with `npm install --package-lock-only --ignore-scripts`, which installs nothing. Agents never install packages on the Mac.
- **Activation on a fresh install.** A fresh install activates the custom theme and plugin whether Devella wrote their starters in that run or their directories already held files. Before, only starters written in the run were activated, so a collaborator's first run on a clone left the site's own theme and plugin inactive. For a directory that already held files, Devella activates what WordPress lists and reports a refusal from WordPress as a warning, because it didn't write those files. `npm run test:install` covers both paths: it puts the plugin's files in place before the install and lets Devella write the theme's starter.
- **Ray's file.** `ray.php` holds the project's absolute path on the machine that created it, so Devella's `.gitignore` block ignores it when Ray is selected. A collaborator's run then creates their own.
- **Host PHP.** Preflight requires PHP 8.4 or later on the host on every run. The `composer.json` Devella creates requires it, so an older PHP used to fail in the Composer stage, after files were written. This replaces the planned tooling check for PHP 7.4 with a warning below 8.4. `npm run test:install` now always requires `php`.
- **Starter checks first.** Stage 5 starts by running the generated checks on both starters in both naming styles, because the starters and both prefix forms have never been through them, and a failure found in stage 6 would mean reworking the mapping.
- **Outdated lock.** After a Composer failure in the tooling stage, the next run's Composer stage continues past exit code 4 so the tooling stage can repair the lock. Rerunning `devella install` is the one recovery path after any tooling failure, and Devella prints no Configra command. Before, the rerun stopped before WordPress, which contradicted the rule that a tooling failure never blocks a working site.
- **Formatting pass.** The Prettier pass runs after every successful tooling run, not only the first, and `devella-config.json` holds no arrays, so Devella's JSON output and Prettier's can't differ.
- **Unreadable Configra config.** A `.configra/config.json` that isn't valid JSON or isn't an object is a tooling failure with Devella's own message, and Configra isn't run.
- **A site without children.** Devella prints one line in place of the hidden `SELECTION_TOOL_NOTHING_TO_CHECK` warnings, which says that the PHP checks start once the site has a custom theme or plugin.
- **Plan structure.** The design of stages 1–4 moved to the architecture document, in present tense, and this plan now covers stages 5–7. The "Done when" conditions of stages 1–4 were removed with it; their dated lines stay.

Recorded on 2026-12-08, after the owner moved Configra's next-release steps into its 0.1.0, in Configra's commits `56d0d7c` and `92979cd`. The first two follow Configra's plan, which the owner approved there. The agent made the others to keep this plan consistent with them, and the owner can overrule any of them before stage 5 starts.

- **Configra features in 0.1.0.** The plugin and theme presets, the `minimums` in the version document, `--decision`, the `nested` layout, and the VS Code option ship in Configra 0.1.0, as its features steps 1, 2a, and 4, and not in a later release. So `~0.1.0` covers every scope choice.
- **Launch gate.** Stage 6 is a required launch gate in Configra's step 12, which only the owner can waive. Configra packs its release candidate and runs Devella's `npm run test:vm` with the tarball. The run includes a standalone plugin and a standalone theme with their own repositories and hooks, so stages 5 and 6 build and test the standalone scopes.
- **VM script input.** The script takes Configra as a checkout or as a tarball. This amends "Configra build" above. The checkout form stays for Devella's own stages, because nothing builds Configra on the Mac. The tarball form is for the gate, which tests the file that will be published. A tarball carries no commit, so only the checkout form captures fixtures.
- **Scopes in the first version.** Stage 5 builds the site rows, then the standalone scopes, then child-local tooling. The gate requires the standalone scopes. Child-local tooling is included because 0.1.0 ships the `nested` layout and Configra put its step 2a first for it. It's built last, so it can leave the first version without changing the rest.
- **Conflict prompts.** Devella asks about each conflict itself and passes the answers with `--decision`, and no longer hands the terminal to Configra. Nothing of that replay was built. It needed a runner mode that passes the terminal through, two extra Configra runs, and a pseudo-terminal in the tests, and it couldn't tell a declined approval from Ctrl+C. Now one `--json` run settles the conflicts, installs, and activates the hooks. This amends "Terminal and desktop checks" above: with no replay, the browser stub is the only such check left.
- **Minimum versions.** Preflight reads Configra's minimums from its version document. Devella keeps only the Node.js and Git minimums its own checks use.
- **Stage 5 order.** Its first step, the VM script's Configra input, needs nothing new from Configra. The others wait for Configra's features steps 1 and 2a, because both change the documents the fixtures record, and the scopes and the conflict prompts need what they add.
- **VS Code.** Devella's first tooling version doesn't select Configra's VS Code option. A user can turn it on through Configra, and Devella's merge keeps it.

Recorded on 2026-12-08, when Configra's features step 1 was checked against its code at `c508362`.

- **Standalone selections.** A standalone child's prefix and text domain go under `wordpress.packages` with the path `.`, and its selections hold no `packages` list, which the plugin and theme presets reject with `SELECTION_PACKAGES_UNSUPPORTED`.
- **PHP and Composer minimums.** Preflight compares PHP and Composer with Configra's `minimums` only when PHP tools are selected, because Configra needs them only for those tools. Devella's own PHP 8.4 check still runs every time.
- **Decision errors.** `PLAN_DECISION_UNKNOWN` and `PLAN_DECISION_NOT_OFFERED` exit with 1, so Devella looks for the codes before it reads the exit code. Configra's README suggests planning again with `--dry-run --json`. Devella runs the command itself again without decisions, which lists the same conflicts and completes when none is left.
- **Handled diagnostics.** Devella leaves `APPLY_CONFLICTS_UNRESOLVED`, `PLAN_DECISION_UNKNOWN`, and `PLAN_DECISION_NOT_OFFERED` out of its output. Their messages name Configra flags, and Devella prints no Configra command for a conflict.

Recorded on 2026-12-08 by the owner.

- **Stage 5 order.** Steps 2 to 5 of stage 5, which are the starter checks, the first fixture capture, the site rows, and the standalone scopes, start without waiting for Configra's features step 2a, because they need only step 1, which has landed. Step 6 waits for step 2a, and captures the fixtures a second time before it adds child-local tooling. This replaces the agent's "Stage 5 order" above, which held every step after the first until step 2a.
