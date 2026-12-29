# Fondstart 3.1 compatibility plan

**Status:** Queued. The owner requested that the plan be recorded on 2026-12-29. Implementation, live verification, merging, and release are not yet authorized by this plan.

**Target:** The supported legacy shell installer on `main`, not the historical shell-script archive on `v3.0-refactor`.

## Objective

Restore the legacy Devella installer's ability to install Fondstart 3.1 into a new local WordPress project, including compatibility with the optional legacy WordPress Toolset. Preserve existing configuration compatibility and avoid an automatic theme migration on existing sites. Keep this small maintenance change independent of the in-progress Devella v3 release and Configra launch.

## Current evidence

Reviewed on 2026-12-29:

| Repository or ref | Commit | Relevance |
| --- | --- | --- |
| Devella `main` | `8c2ddee31404e49c5caf06357f8b495d8343ad46` | Legacy patch base |
| Devella `v3.0-refactor` | `831efa0ba2c5e170e86252c6cd77a461f146a21c` | Active v3 implementation and release plan |
| Fondstart `main` and `v3.1.0` | `e9cbd584f5a0c54c9ef845429ffbe498d1e31948` | Current release identity |
| Fondstart original PR #4 merge | `4027cca53abe8b2b34219870b18b97f8ac1211af` | Historical merge; history was subsequently rewritten |
| Legacy WP Toolset `main` | `b6410a75f28b87a8e0a12e20e4472357d106d331` | Five affected workspace configuration templates |

Primary references:

- [Fondstart PR #4](https://github.com/CassidyDC/fondstart/pull/4) and [3.1.0 release](https://github.com/CassidyDC/fondstart/releases/tag/v3.1.0).
- [Fondstart theme header](https://github.com/CassidyDC/fondstart/blob/e9cbd584f5a0c54c9ef845429ffbe498d1e31948/style.css) and [local Toolset instructions](https://github.com/CassidyDC/fondstart/blob/e9cbd584f5a0c54c9ef845429ffbe498d1e31948/README.md#quick-start-guide).
- [Legacy Toolset files](https://github.com/CassidyDC/cassidydc-toolset-dev-wp/tree/b6410a75f28b87a8e0a12e20e4472357d106d331/files/wp-content).
- [Devella v3 release plan](https://github.com/CassidyDC/devella/blob/v3.0-refactor/docs/plans/generated/v3-release-plan.md).

The Fondstart rename changed the repository and theme directory from `cassidydc-block-theme` to `fondstart`, the PHP namespace from `CassidyDC\\BlockTheme` to `CassidyDC\\Fondstart`, the text domain and pattern slug prefix to `fondstart`, and the asset handle prefix from `cu` to `fondstart`. Fondstart 3.1 requires WordPress 6.9 or later and PHP 8.3 or later. It also fixes the fatal editor error when Ray is not installed. These are upstream requirements and results, not Devella integration-test results.

The legacy README names Fondstart, but `scripts/constants.sh`, `scripts/wp-install.sh`, and a comment in `config.sh` retain the old identity. GitHub's API resolves the old repository name to the renamed repository; the SSH redirect was not tested. A successful redirect would not solve the obsolete local directory.

The optional Toolset is enabled by default. Its copied `files/wp-content/package.json`, `composer.json`, `phpcs.xml`, `phpstan.neon`, and `.gitignore` contain the old path. Replacing the Devella slug alone would leave its workspace, build, PHP checks, and ignore examples inconsistent.

The review found no applicable open PR or existing fix on the inspected remote branches. `v3.0` and `v3.0-refactor` retain old names in historical reference/archive files; those are not the live installer. The v3 refactor accepts arbitrary custom theme slugs, preserves populated theme directories, and activates the selected custom theme on fresh installation. Local unpushed changes were not inspected.

## Scope and decisions

- Implement on this maintenance branch based on legacy `main`. Recheck the branch head, remote changes, and local worktrees before starting. Reconcile any newer overlapping work instead of duplicating it.
- Keep the existing user-facing `INSTALL_CASSIDYDC_BLOCK_THEME` boolean and its default. Retain the existing slug variable name for compatibility; change its value to `fondstart` and centralize the canonical SSH repository URL.
- Preserve default-branch clone behavior. The 3.1.0 tag identifies the verified release baseline; do not claim later main commits are the tested 3.1 release. An explicit pinned starter ref is a separate enhancement.
- Preserve existing already-installed-theme behavior: no reinstall, no reactivation, no removing an existing repository's origin.
- Fail closed before writes if the legacy directory or symlink exists and starter-theme installation is enabled. Do not rename directories, change WordPress theme options or migrate customized code, templates, global styles, handles, child themes, text domains, namespaces, or site data.
- Do not make the legacy installer generally safe for existing sites by assertion. Its existing content cleanup and config-copy steps may still change a site even when the starter theme is disabled.
- Do not modify Fondstart, Configra, the upstream legacy Toolset repository, the archived shell files, or the v3 release gate as part of this maintenance change.
- Do not add a dedicated Fondstart installer to v3 now. Consider a generic, optional starter-source selection separately after its release gates are satisfied.

## Stage 1: Implement the compatibility fix

- [ ] Confirm the legacy installer and Toolset references still match the reviewed sources. Search the repository for the old slug, option name and new slug.
- [ ] Update `scripts/constants.sh`: set `CASSIDYDC_STARTER_THEME_SLUG='fondstart'` and define a canonical Fondstart clone URL such as `FONDSTART_THEME_REPO='git@github.com:CassidyDC/fondstart.git'`.
- [ ] Update `config.sh`: retain the existing flag, replace its obsolete repository comment with Fondstart.
- [ ] Update `install.sh`: add the legacy-directory and symlink guard after config loading and before any project writes or external commands. Provide an actionable error that distinguishes skipping the theme step from a safe site migration.
- [ ] In the optional Toolset cloning/copy step, check sparse-checkout success and, only when the starter theme is also selected, adapt literal `themes/cassidydc-block-theme` paths in the five known staged templates to `themes/fondstart` before copying. Preserve any commented ignore exceptions as comments. Do not introduce a broad replacement of user files or alter the pre-existing copy behavior. Handle adaptation errors before npm installation.
- [ ] Update `scripts/wp-install.sh`: use the canonical URL and slug for clone, lookup, activation and origin removal; stop with a nonzero exit on failed clone, lookup, activation or remote removal. Never print a false success or launch the dashboard after these errors. Do not auto-delete a partial clone or an occupied destination.
- [ ] Update `README.md` with the new path, version requirements, configuration compatibility, legacy migration guard, and Toolset build setup limitations. Update `CHANGELOG.md` only when a release version/date is approved.
- [ ] Inspect the complete diff and verify that unrelated installer functionality and legacy options are unchanged.

The prior review produced a five-file patch and a 14-case isolated, mocked Bash harness. Those artifacts are review inputs, not changes already applied to this repository. Use them if provided locally, refresh them against the current maintenance base and repository conventions, and retain the tests in an appropriate repository test location when implementing. The review's patch applicability, Bash syntax and all 14 mock cases passed in scratch copies; repeat these checks on the actual implementation.

## Stage 2: Verify without installing dependencies

Run in an isolated checkout/worktree:

```sh
git status --short
git rev-parse HEAD
git diff --check
git diff --stat
git grep -n -e cassidydc-block-theme -e CASSIDYDC_STARTER_THEME_SLUG -e INSTALL_CASSIDYDC_BLOCK_THEME -e fondstart
bash -n install.sh
bash -n config.sh
bash -n scripts/constants.sh
bash -n scripts/wp-install.sh
```

If using the review patch, run `git apply --check /absolute/path/devella-fondstart-3.1-compatibility.patch` **before** applying it. Run the supplied verification script against the patched checkout with `bash /absolute/path/devella-fondstart-3.1-verification.sh "$PWD"`, or its adopted repository equivalent. Run ShellCheck if available, distinguishing baseline warnings from new findings.

| Case | Expected behavior |
| --- | --- |
| Fresh starter install, Toolset off | Clone canonical URL to `wp-content/themes/fondstart`, lookup and activate by slug, remove cloned origin |
| Fresh, both options enabled | Adapt all five copied templates; preserve other contents |
| Both options disabled | No starter clone, lookup, activation or Toolset adaptation |
| Toolset only | No Fondstart clone or forced Fondstart workspace path |
| Fondstart already installed | No clone, activate, or remote removal; preserve active theme |
| Legacy folder exists | Fail before project writes/external commands; preserve custom files |
| Legacy dangling symlink exists | Fail before project writes/external commands; preserve link |
| Legacy folder, starter flag false | Skip only starter step; guard does not imply safe full rerun |
| Occupied invalid Fondstart path | Abort without overwriting files |
| Clone failure | Stop before lookup/activation/remote removal |
| Theme lookup failure | Stop before activation/remote removal |
| Theme activation failure | Stop before origin removal/dashboard launch |
| Origin removal failure | Stop without false success |
| Sparse checkout failure | Stop before copying/installing npm packages or cloning the theme |

- [ ] All syntax checks pass.
- [ ] All 14 isolated mocked cases pass. No real DDEV, Git clone, npm, Composer or network access in these cases.
- [ ] Remaining old-slug references are intentional guard/substitution text or historical documentation; no stale live installer command.

## Stage 3: Verify a real disposable WordPress installation

Requires owner approval before starting a real DDEV/Docker or package-install session. Use a fresh uniquely named disposable project, not a client site. Copy the patched shell installer into the project's `ddev-local-wp-setup` directory, select test options in its `config.sh`, and run it from the project root. Test the starter option alone, both defaults enabled, and a starter-disabled project. Check the relevant WordPress and PHP versions first.

After successful starter installation:

```sh
ddev wp core version
ddev exec php -v
ddev wp theme get fondstart --format=json
ddev wp theme is-active fondstart
ddev wp option get stylesheet
ddev wp option get template
git -C wp-content/themes/fondstart rev-parse HEAD
git -C wp-content/themes/fondstart remote -v
test -f wp-content/themes/fondstart/style.css
test ! -e wp-content/themes/cassidydc-block-theme
ddev wp eval 'echo defined("HANDLE_PREFIX") ? HANDLE_PREFIX : "missing";'
ddev wp eval 'echo WP_Block_Patterns_Registry::get_instance()->is_registered("fondstart/box-default") ? "registered" : "missing";'
```

- [ ] Verify `fondstart` is the installed and active stylesheet/template identity and no old directory was created. Validate theme version and source commit; for the current release expect version 3.1.0 and `e9cbd584f5a0c54c9ef845429ffbe498d1e31948` if upstream main is unchanged. If main advanced, record and explicitly verify that newer candidate or reproduce using the release.
- [ ] Verify the cloned origin was removed only for the fresh theme. Confirm handle prefix and pattern registration.
- [ ] Open frontend, Block Editor, Site Editor, and a 404 route, without Ray installed. Inspect debug log and browser console for PHP fatal errors, broken patterns, asset metadata, standalone favicon links and header/footer visibility. Treat upstream-documented starter placeholders and pre-existing lint warnings separately from regressions.
- [ ] Verify all five copied Toolset configuration paths; parse JSON and inspect PHP configuration. Confirm opt-out leaves starter installation disabled.
- [ ] In the disposable project, copy the Toolset's theme-specific `package.json` and `webpack.config.js` into `wp-content/themes/fondstart` as described by Fondstart's README. Keep ignore exceptions under explicit user control. From `wp-content`, run `npm install`, `composer install`, `npm run build:theme`, `composer syntax`, `composer lint`, and `vendor/bin/phpstan analyse --memory-limit=2G` as appropriate. Record errors and baseline warnings. This is the documented manual build setup, not a newly automated part of this fix; the old installer copies only root Toolset files and runs npm before cloning the theme.
- [ ] Record exact Devella, Fondstart and Toolset refs, environment versions, commands, outcome and any remaining limitation; remove the disposable test project and containers according to the approved test procedure.

## Stage 4: Review and hand over

- [ ] Keep this plan current with completed checks, dates, and evidence; do not check off tests that have not run.
- [ ] Commit implementation and tests in a reviewable change, using the repository's plain sentence-case imperative commit style (for example, `Support Fondstart 3.1 in the legacy installer`) and applicable CassidyDC attribution policy.
- [ ] Request owner review before merging to main, tagging or publishing. If the owner decides to make a legacy maintenance release, evaluate its version and changelog separately (do not assume a version).
- [ ] When reconciling main into v3, retain the v3 release workflow and historical archives as they are. Do not promote this legacy shell compatibility work into the archived scripts as live code.
- [ ] Consider a follow-up v3 starter-source feature only if the owner wants automatic Fondstart acquisition. Test pre-cloning Fondstart and choosing its custom theme slug with the generic v3 workflow, preserving existing files and using Configra for tooling. Do not duplicate the existing Configra integration or launch its release tests from this plan.
- [ ] If the legacy Toolset will continue to be maintained for standalone users, propose a separate upstream change using project-specific workspace paths rather than hardcoded theme names. Do not change that repository under this plan.

## Completion criteria

The legacy installer reliably clones and activates the new Fondstart identity for new setups; the optional copied Toolset configuration targets the correct directory; opting out and already-installed cases retain their behavior; legacy and failed installation cases fail safely; both editors and the frontend work in a real disposable WordPress installation without Ray; and all verification evidence is recorded against exact candidate refs. The owner controls merge and release.

## Owner decisions before implementation or release

1. Approve beginning Stage 1 on this maintenance branch.
2. Confirm the default-branch clone behavior or request an explicitly pinned starter ref (recommended: retain existing behavior for this narrow fix).
3. Approve a real disposable DDEV/Toolset verification session before Stage 3.
4. Decide whether a legacy maintenance release is useful before Devella v3 ships (recommended: review the small legacy fix independently, release only if still required).

No implementation or live tests were launched while recording this plan.
