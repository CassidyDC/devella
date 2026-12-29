# Devella v3 release plan

This plan takes `v3.0-refactor` from its current state to a merged, published release. It covers what the [Configra integration plan](../archive/configra-integration-plan.md) left open, which is the run on Configra's release candidate and stage 7, and adds what no plan covered: preparing the branch, merging it into `main`, and releasing it.

**Status:** The owner approved this plan on 2026-12-25 and started stages 6a and 6b. Stage 6a was done that day. Stage 6b passed on 2026-12-26, with Devella's `66b0d54` and Configra's release candidate `4938d18`. Configra named a new candidate, `d2339fb`, on 2026-12-27. The owner approved repeating stage 6b on it, and it passed that day with Devella's `46f7557`. On 2026-12-28 Configra named `32c0dca`. The owner approved repeating stage 6b on it, and it passed on 2026-12-29 with Devella's `f9ad7cb`. Its handover to Configra's agent is still open. Stage 7 waits for Configra `0.1.0` on npm. This is the working plan, and the Configra integration plan is archived.

**New commit IDs:** On 2026-12-29, this branch and Configra's `refactor` were rebuilt to leave out files that don't belong in a public repository. Configra's commits since 2026-11-23 and Devella's since 2026-12-01 have new IDs, and this plan uses the new ones. The code and the shipped files are the same, so the recorded results still count, although the runs were on the old commits. Both branches were rebuilt once more that evening. It changed only commit messages and the IDs that files name, and this plan uses the newest IDs.

The stage numbers continue from the integration plan, because Configra's plans refer to Devella's stage 6 and stage 7 by number. The [architecture document](../../references/generated/architecture.md) and the [CLI reference](../../references/generated/cli.md) describe how the finished stages work, so this plan doesn't repeat their design.

## Where things stand

**Current update (2026-12-29):** The active Configra candidate is `32c0dcad51585ca1efa36fb1bdea26c29d57c277`. Stage 6b passed on it at Devella's `f9ad7cb94313d44b5562a0ab87af7f93690f5d23`, which has the captures from that candidate, and [CI passed](https://github.com/CassidyDC/devella/actions/runs/52519534107) there on both Node versions. See [Configra's coordinated release verification record](https://github.com/CassidyDC/configra/blob/refactor/dev/docs/references/release-verification.md) for the rewritten commit IDs. The package still declares `1.0.0` and doesn't depend on Configra yet.

Historical snapshot checked on 2026-12-25 at Devella's commit `a7b2a93`, before stage 6a, except for Configra's candidate, which was checked again on 2026-12-27.

- Stages 1–5 are done. Stage 6 passed on 2026-12-16 against Configra's `10f930c`, which was never a release candidate.
- `npm test` (139 tests), `npm run check`, `npm run lint:docs`, and `npm run lint:scripts` pass on the Mac. The VM, package, and full-install tests weren't run in this review.
- Sixteen commits aren't pushed. CI last ran on `312fe86`, so it has never covered stages 5 and 6.
- Configra's release candidate is `d2339fb`, named in its new working plan, `dev/docs/plans/generated/launch-plan.md`. Only `README.md` differs between its shipped files and those of `4938d18`, the candidate before it. That one replaced `143f628` after 49 defects were fixed and WordPress CSS moved to Stylelint 18. All of Configra's own gates have passed on `d2339fb`.
- Neither `@cassidydc/configra` nor `devella` is on npm.
- `origin/main` has two commits the branch lacks. Merging them conflicts only in `README.md`, in four places.
- `package.json` says `1.0.0`. The last release is `v2.4.0`, and the documents call this work v3.

## What the review of the integration plan found

| Finding                                                                                                                                                                                                                                             | What this plan does                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| The plan ends when the work is pushed and handed over. It has no steps for the merge, the version, the changelog date, or the release.                                                                                                              | Adds stages 8 and 9.                                   |
| It says to rerun stage 6 once Configra names a candidate. That happened on 2026-12-16, and the rerun never started. All 30 captured documents fail against the schemas in Configra's current build, which require the new `python` and `uv` fields. | Stage 6b.                                              |
| Any change to what the gate runs means repeating the gate, and two code changes are still open.                                                                                                                                                     | Stage 6a makes those changes before the candidate run. |
| Stage 7 expects the full-install driver to meet the tooling questions only on the Mac. The Ubuntu VM's plain install will meet them too, because `npm ci` installs Configra there.                                                                  | Stage 7, step 4.                                       |
| Stage 7 updates only the README. The changelog, the CLI reference, `changes.md`, the architecture document, `AGENTS.md`, and script comments also say that Configra isn't a dependency yet.                                                         | Stage 7, step 7.                                       |
| The VM script was to accept a Configra version from the registry. After stage 7, the packed Devella brings that Configra in by itself.                                                                                                              | Stage 7, step 6 replaces the version input.            |
| The push rule asks for a VM run on the commit being pushed, but recording that run's result makes a new commit.                                                                                                                                     | [Execution rules](#execution-rules) settle it.         |
| Several sections still describe finished work as future work, such as questions "hidden until stage 5".                                                                                                                                             | The plan is archived as a record and not corrected.    |

## Questions for the owner

The owner answered questions 1 to 4 on 2026-12-25 and questions 5 and 6 on 2026-12-29, as [Decisions](#decisions) records. Each of the others has a recommendation, which applies only once the owner agrees.

| #   | Question                                                                                                            | Recommendation                                                                                                                                              | Needed before |
| --- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | Approve this plan and start stages 6a and 6b?                                                                       | Yes. Neither needs Configra to be published.                                                                                                                | Stage 6a      |
| 2   | Push the local commits now, as an exception to the push rule?                                                       | Yes. They exist only on this Mac, CI would cover them for the first time, and the integration plan records that every VM task passed on them on 2026-12-16. | Stage 6a      |
| 3   | Every site Devella creates gets a `composer.json` with the name `cassidydc/devella` and the MIT license. Keep that? | Remove both fields. They describe Devella, not the user's site, and Composer doesn't need them there.                                                       | Stage 6a      |
| 4   | The wizard suggests `CassidyDC\<Name>` as every custom theme's or plugin's namespace. Keep that?                    | Keep it if Devella is mainly for CassidyDC. Otherwise suggest `<Name>` alone. The user can edit it either way.                                              | Stage 6a      |
| 5   | Run `npm ci` on the Mac in stage 7?                                                                                 | Yes. Otherwise `npm test` fails there, because the tests will read Configra's schemas from `node_modules`.                                                  | Stage 7       |
| 6   | Allow real Configra runs in the Mac's full install?                                                                 | Yes, for the Site scope only. It's the one check of tooling, Docker, and macOS together, and it runs in a throwaway directory.                              | Stage 7       |
| 7   | Wait for stage 7 before merging into `main`?                                                                        | Yes. Merging removes the working `install.sh` from `main`, and the new README's install command fails until `devella` is on npm.                            | Stage 8       |
| 8   | Merge with a merge commit or a squash?                                                                              | A merge commit. Configra's plan cites Devella commits by ID, and they stay reachable from `main`.                                                           | Stage 8       |
| 9   | Release as `3.0.0`?                                                                                                 | Yes. It follows `v2.4.0` and matches the documents.                                                                                                         | Stage 8       |
| 10  | Publish by hand or through a release workflow?                                                                      | By hand for the first release. npm's trusted publishing can be set up only once the package exists.                                                         | Stage 8       |

Questions 3 and 4 come early because Configra's `devella-site` fixture copies the files Devella creates, so a later change would repeat part of its launch gate.

### Decisions to confirm

Agents made these between 2026-12-08 and 2026-12-15 and left them for the owner to overrule. They are the ones a user of Devella would notice. The full record is in the integration plan's [Decisions](../archive/configra-integration-plan.md#decisions).

- The first version includes child-local tooling.
- Keeping a competing configuration, such as the project's own Prettier config, fails the tooling stage, and the next run asks again.
- A standalone theme or plugin can't move back into the site's tooling.
- Devella never removes a package the user added through Configra, and refuses to make it standalone.
- The site's `.gitignore` ignores the `wp-config.php` that DDEV manages.

Two older choices take effect for every user once stage 7 declares the dependency, so check that they still hold:

- The tooling question defaults to yes. A default install then adds npm and Composer development packages, and Git hooks when the site has a repository.
- When tooling fails after WordPress succeeds, the install exits with 1 and doesn't open the dashboard, although the site works.

## Execution rules

These carry over the rules the owner set on 2026-12-01 and the ones added since. The owner approved the two marked "New" with this plan.

### Pacing

- Don't start a stage until the owner says to. After that, continue without stopping for review, except for a blocker that needs the owner and would be costly to undo.
- Stop at the end of stage 6b, because stage 7 waits for Configra's release, and at the end of stage 7, because the merge and the release are the owner's.
- Check off each step and record each decision, with its date, in the commit that makes it.
- Agents never publish to npm, merge into `main`, or create a GitHub release.

### Checks

- On the Mac, run only the checks that install nothing: `npm test`, `npm run check`, `npm run lint:docs`, and `npm run lint:scripts`. In stage 7, `npm ci` may run there too, as question 5 decides.
- Everything that installs packages runs in fresh Tart VMs through `npm run test:vm`. The one exception is `npm run test:install` on the Mac's own Docker, which removes its DDEV project and directory even when it fails. From stage 7, it may run the real Configra there, for the Site scope only, as question 6 decides.
- Before a push, all of these pass on the commit being pushed: the Mac's checks, `npm run test:vm` in both VMs without `--only` or `--cases`, and `npm run test:install` on the Mac. Until stage 7, the VM run also takes `--configra <checkout> --configra-commit <commit>`.
- **New:** a commit that changes only files under `docs/plans/` doesn't need another VM run, so the commit that records a result can follow the one that was tested.
- **New:** a push of `v3.0-refactor` that the owner approves by name, as in question 2, doesn't need the VM run.
- Keep `check.yml` on a standard GitHub runner.

### VMs and Configra's checkout

- Never start, change, or delete a VM the script didn't create. It deletes only its own `devella-test-` clones, by exact name.
- Don't run `npm run test:vm` while Configra's own VM tests are running. The two together exceed the Mac's memory.
- Configra's checkout is read-only for Devella's agent: no builds, installs, or commits there. Never link Configra into Devella's checkout.

### Dependencies

- Change the lock only with `npm install --package-lock-only --ignore-scripts`. `npm ci` in the VMs proves it.
- Keep Configra at `~0.1.0`. During 0.x it ships breaking changes only in minor releases, so a contract problem found after 0.1.0 needs a new Configra minor and a new range here.
- Never select an opt-in Configra tool just because its schema gained the ID.

## Stages

A stage is done when its "Done when" line holds and the [checks](#checks) pass.

### 6a. Prepare the branch

This needs nothing from Configra. It comes first so the candidate run tests the final code.

1. [x] **Adopt this plan.** Move the integration plan to `docs/plans/archive/` with a status line that points here. Update the links in `AGENTS.md`, `README.md`, `cli-restructure.md`, `architecture.md`, and this plan, and set this plan's status. Leave the names of the Mac's other VMs out of the archived copy, because the repository is public.
2. [x] **Push the existing commits,** if question 2 is answered yes, and wait for CI to pass.
   - Done on 2026-12-25. CI passed on `10a7879`, on Node.js 24.15.0 and the latest release.
3. [x] **Merge `origin/main` into the branch.** Keep the branch's `README.md` and add the License section from `main`.
4. [x] **Stop hiding warnings about other tools.** For a site without packages, `reportDiagnostics` in `src/install/tooling.js` replaces every `SELECTION_TOOL_NOTHING_TO_CHECK` warning with one line about PHP. Configra also uses that code for tools that have nothing to do with PHP, and it added more of them after `10f930c`. So a user who selected one isn't told why it's missing.
   - Without packages, every selected PHP tool reports that warning. So hide the warnings only when there are no more of them than PHP tools in the result's `selections.tools`: `php-lint`, `phpcs`, `php-compatibility`, and `phpstan`. Otherwise print them all. This still reads no message text.
   - Add a unit test with one extra warning, and update the architecture document.
5. [x] **Apply the answers to questions 3 and 4** in `src/install/templates/composer.js` and `src/config/settings.js`, with their tests. If either changes a generated file, tell Configra's agent, whose fixture copies it.
6. [x] **Correct the changelog.** Point the entry about `docs/changes.md` to `docs/references/generated/changes.md`. Remove Git from the entry that says unfinished options are hidden, because the wizard now asks about it.

Done when: the steps are committed, the Mac's checks pass, and `git merge-tree --write-tree HEAD origin/main` reports no conflict.

### 6b. Run stage 6 on Configra's release candidate

This is the launch gate that step 7 of Configra's `dev/docs/plans/generated/launch-plan.md` waits for. The current candidate is `32c0dcad51585ca1efa36fb1bdea26c29d57c277`, named on 2026-12-28. It replaced `d2339fb`, which passed this stage on 2026-12-27. The earlier `4938d18` passed on 2026-12-26. The owner approved the repeat on 2026-12-29, and steps 1, 2, 4, and 5 passed that day. Step 6 is open. Before starting a run, check "Current state" in the same file for a newer one, and wait until Configra's own VM runs have finished.

1. [x] **Capture the fixtures** (2026-12-26 from `4938d18`, 2026-12-27 from `d2339fb`, 2026-12-29 from `32c0dca`) with `npm run test:vm -- ubuntu --configra <checkout> --configra-commit <candidate> --only capture`, and commit them.
2. [x] **Read what changed for a Devella site** (2026-12-26 for `4938d18`, 2026-12-27 for `d2339fb`, 2026-12-29 for `32c0dca`). Compare the new `init` documents with the old ones for new default files, hooks, prerequisites, and install phases. The schema changes known on 2026-12-25 shouldn't need code: Devella reads only the five minimum versions it knows, and its schema validator supports every keyword in those schemas. Between `143f628` and `4938d18`, these also changed for a Devella site:
   - the versions of Stylelint, `@wordpress/stylelint-config`, `@wordpress/eslint-plugin`, and `@wordpress/scripts`;
   - the place of its line in `.gitattributes`, the exclusions of the PHP tools, and the Markdown and commit-message hooks;
   - what a rerun does after an interrupted or failed run, which Devella's own retry relies on;
   - when it refuses a selected package below a symbolic link or in another repository, which is now while planning. A package that a run drops after it became a repository is still refused with `APPLY_UNSAFE_PATH`, as the `update-unsafe-path` capture expects.

   Its source at `4938d18` keeps the flags, the exit codes, the output schema's structure, and every diagnostic code Devella reads, so no code change is expected.

   The captured documents confirm it. Every status, exit code, install phase, and default selection is the same as at `10f930c`, apart from the number of files written. A site gets three new files, `.configra/scripts/staged-files.mjs`, `.configra/scripts/files.mjs`, and `.configra/phpstan-extensions.php`, and the newer Stylelint and WordPress packages. The version document adds minimums for `python` and `uv`, which Devella ignores because its sites select no Python tool. Only the unit test that lists the minimums changed.

   Nothing changed between `4938d18`, `d2339fb`, and `32c0dca`. All 33 captured documents are the same, and only the commit in `source.json` differs.

3. [x] **Remove the empty `composer.json` workaround.** Done on 2026-12-26, before the capture, because it needs no VM. Configra fixed the defect in `143f628`, which `4938d18` contains, and no release without the fix will exist. Delete `removeEmptyComposerFile` from `src/install/tooling.js`, its unit test, and its sentence in the architecture document. The contract test's two moves from child-local tooling to standalone check in step 4 that the fix is enough. If they fail, restore the function and tell Configra's agent.
4. [x] **Run every check** (2026-12-26 on `4938d18`, 2026-12-27 on `d2339fb`, 2026-12-29 on `32c0dca`) on that commit: `npm run test:vm -- --configra <checkout> --configra-commit <candidate>`, then on the Mac `npm run test:install` and `npm run test:install -- --force-failure`.
5. [x] **Record and push** (2026-12-26 for `4938d18`, 2026-12-27 for `d2339fb`, 2026-12-29 for `32c0dca`). Add the candidate, Devella's tested commit, and the date here. Push, and wait for CI to pass.
6. [ ] **Hand over** (2026-12-26 for `4938d18`, 2026-12-28 for `d2339fb`). Tell the owner that the stage passed, and give Configra's agent the tested Devella commit. Its agent then runs the gate with the packed tarball.

Done when: every VM task and the Mac's full install pass on the candidate, and CI passes on the pushed branch.

If Configra names another candidate, repeat steps 1, 2, 4, 5, and 6. If only Devella changes something the gate runs, repeat steps 4 to 6.

### 7. Declare the dependency

Starts when `npm view @cassidydc/configra@0.1.0 version` prints `0.1.0` and the owner says to start. Questions 5 and 6 were both answered yes on 2026-12-29.

1. [ ] **Update `package.json` and the lock** in one change:
   - Add `@cassidydc/configra` at `~0.1.0` to `dependencies`.
   - Update the development dependencies. On 2026-12-25, `npm audit` reported 12 vulnerable packages among them, and none among the runtime dependencies. Six have compatible fixes. The other six need `markdownlint-cli2` 0.25, a breaking release.
   - Approve lefthook's install script for the version in the lock. The current approval names `2.1.10`, and `2.2.1` is installed.
2. [ ] **Run `npm ci` on the Mac,** as question 5 decides, so the unit tests that need Configra also run there.
3. [ ] **Read the schemas from the installed package.** Replace the tests' `schemas/` fixtures with `@cassidydc/configra/schemas/<file>`, delete the copies, and stop `scripts/capture-fixtures.js` from recording them. The resolver test must now find Configra within `~0.1.0`, where today it also accepts a missing one.
4. [ ] **Update the full-install driver.** In `scripts/test-install.js`, a run without `--scope` saves `tooling: { enabled: false }` when Configra resolves, and checks that no Configra command ran. As question 6 decides, `--scope site` also runs on the Mac with the installed Configra. The other scopes stay in the VMs.
5. [ ] **Add a registry smoke test** as `npm run test:registry`, and run it in `check.yml` and in both VMs. It installs only the packed Devella in a clean project, then checks that:
   - the packed `package.json` declares `~0.1.0`, and Devella finds a Configra in that range;
   - the version document and the three exported schemas are valid;
   - the installed tooling stage completes an `init` and an unchanged `update` for a site without a custom theme or plugin, which needs no PHP or Composer.
6. [ ] **Let the VM script test the published Configra.** Without `--configra`, the consumer project installs only the packed Devella, and the contract test and the full installs with tooling run against the Configra it brings. `--configra` stays for testing an unreleased one.
7. [ ] **Update the documents.** The README needs the tooling setup and its requirements, and loses the paragraph that calls toolsets deferred. Remove "until Configra 0.1.0 is published" from `CHANGELOG.md`, `cli.md`, and `changes.md`. Update the Validation section of `architecture.md`, the commands in `AGENTS.md`, and the header comments of `test-vm.js` and `test-install.js`.
8. [ ] **Run every check, push, and wait for CI.** Then tell the owner that the branch is ready to merge.

Done when: CI passes with the declared dependency, and the smoke test, the contract test, and the full installs pass in the VMs against the published Configra.

### 8. Merge and release

Steps 4 and 5 are the owner's. An agent can do the others.

1. [ ] **Set the version** in `package.json` and the lock. Rename the changelog's Unreleased section to that version and the release date. Add a short upgrade note: v3 is an npm command that replaces the shell script, which stays available at the `v2.4.0` tag.
2. [ ] **Check the package.** `npm view devella` still finds nothing, so the name is free. `npm pack --dry-run` lists only `bin/`, `src/`, `package.json`, the README, and the license.
3. [ ] **Open the pull request** into `main` when the owner asks for it, and wait for CI to pass.
4. [ ] **Owner: merge** the pull request, as question 8 decides.
5. [ ] **Owner: publish** with `npm publish` from a clean checkout of the merge commit, right after the merge, so the README's install command works. Then create the GitHub release and its tag on the same commit.
6. [ ] **Check the release** in a fresh Ubuntu VM: `npm exec --package=devella -- devella --version` prints the new version, and one full install passes with the published package.

If publishing fails after the merge, the README's instructions for running from a checkout still work. Fix the problem through a new pull request.

Done when: the published package installs a site in a clean VM, and `main`, the tag, and npm hold the same version.

### 9. After the release

1. [ ] Tell Configra's agent the released version and commit.
2. [ ] With the owner's confirmation, delete the merged branches `v3.0`, `v3.0-refactor`, and `hooks-updates` on GitHub. `code-standards-files` holds one commit that was never merged, `e532ad1`, so ask about it separately.
3. [ ] Update the repository's description on GitHub, which still describes an installation script.
4. [ ] Set up trusted publishing on npm for later releases.
5. [ ] Go through the local `docs/TODO.md`. Configra replaces most of its toolset entries, so check each one. Its two `upload_dirs` entries are still open.
6. [ ] Add an Unreleased section to the changelog, archive this plan, and update `AGENTS.md`.

## Risks

- **The candidate changes again.** Each new one repeats stage 6b. It happened to `4cfb2ca` and `143f628`. Before starting, ask Configra's agent whether its own gates have passed on the current candidate.
- **A contract problem appears after Configra is published.** The `~0.1.0` range won't pick up the minor release that fixes it. Don't waive or shorten stage 6b to save time.
- **An install fails because of the registry.** Generated manifests use version ranges, so a bad upstream release can break a run with no change here. That happened on 2026-12-15 with a Babel package. Check the registry first. The smoke test brings the same risk into CI.
- **The npm name is taken before the release.** `devella` is the package and the command, so a rename would touch both and every document.

## Not in this plan

- Selecting Configra's VS Code option, or any other opt-in tool, by default.
- Moving a standalone theme or plugin back into the site's tooling.
- A CI job that tests Devella and Configra from both repositories.
- Reading configurations saved by the v2 shell script.

## Decisions

Add decisions here, dated, in the commit that makes them.

Recorded on 2026-12-25 by the owner.

- **Plan.** This plan is approved, and stages 6a and 6b can start.
- **Early push.** The commits up to `10a7879` are pushed without a VM run.
- **Composer manifest.** The `composer.json` Devella creates has no `name` and no `license`, because they described Devella and not the user's site.
- **Namespace suggestion.** `CassidyDC` is only an example of a vendor name in the namespace question, never part of its default answer.

Recorded on 2026-12-26 by Devella's agent.

- **No automatic updates in the Ubuntu VM.** `scripts/test-vm.js` turns them off before it installs anything, along with the service restarts after an install. Configra's agent traced two lost VM connections in its own Ubuntu runs to an update that restarted the guest agent, and Devella's runs use the same image and the same kind of connection. The first run of stage 6b tests the change here.
- **Stage 6b passed.** Devella's `66b0d54` passed on Configra's `4938d18`. In both VMs, that covers the unit tests, the package check, and all 24 contract cases. The Ubuntu VM also ran the full installs, including the seven with tooling. On the Mac, the full install and its forced failure passed, and [CI passed](https://github.com/CassidyDC/devella/actions/runs/51844496981) on Node 24.15.0 and the latest release. The child-local moves to standalone pass without the empty `composer.json` workaround. Configra's agent then reported that the same VM run also passed in both VMs with the packed Configra `0.1.0`, built from `4938d18`, whose SHA-256 is `4a1485137c4b70f1d3270a6fc048ee197cd2a3b730202ddd60e2a57a9d186403`. A new Configra candidate would repeat this stage.

Recorded on 2026-12-27 by Devella's agent.

- **Stage 6b passed on the new candidate.** The owner approved the repeat. Devella's `46f7557` passed on Configra's `d2339fbadb193c0f5ad8b2b0c4b01ab499492d3b`. In both VMs, that covers the unit tests, the package check, and all 24 contract cases. The Ubuntu VM also ran the full installs, including the seven with tooling. On the Mac, the full install and its forced failure passed, and [CI passed](https://github.com/CassidyDC/devella/actions/runs/52073911607) on Node 24.15.0 and the latest release. The site Devella creates is the same as at `66b0d54`: no code changed, and neither did any captured document. Configra's agent still has to run Devella's VM tests on the packed candidate.

Recorded on 2026-12-29 by the owner.

- **`npm ci` on the Mac.** Devella's agent may run it in stage 7. Without it, `npm test` would fail there, because the tests will read Configra's schemas from `node_modules`.
- **Real Configra on the Mac.** The Mac's full install may run the real Configra, for the Site scope only.
- **Repeat of stage 6b.** Devella's agent may run it on Configra's candidate with the stacked logo.

Recorded on 2026-12-29 by Devella's agent.

- **Stage 6b passed on `32c0dca`.** Devella's `f9ad7cb` passed on Configra's `32c0dcad51585ca1efa36fb1bdea26c29d57c277`. In both VMs, that covers the unit tests, the package check, and all 24 contract cases. The Ubuntu VM also ran the nine full installs, including the seven with tooling. On the Mac, the full install and its forced failure passed, and [CI passed](https://github.com/CassidyDC/devella/actions/runs/52519534107) on Node 24.15.0 and the latest release. No code changed since `46f7557`, and neither did any captured document.
- **The capture and the macOS run came before the evening's rebuild.** They ran on the same code under the old commit IDs, `6765f0e` for Configra and `4b5296e` and `fb8b120` for Devella. Ubuntu, the Mac's installs, and CI ran on the new IDs. An earlier Ubuntu run stopped partway, because the Mac went to sleep.
- **Still to do for Configra's gate.** Configra's agent checks its site fixture and runs Devella's VM tests on the packed candidate.
