<!-- markdownlint-disable MD033 MD041 -->
<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/CassidyDC/devella/2a1aca7fe5d6f47247b5e0185e2bb070b3aa6954/assets/images/logos/devella-readme-symbol-reversed@2x.png">
    <img src="assets/images/logos/devella-readme-symbol-positive@2x.png" alt="" height="62" align="middle"></picture>&nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/CassidyDC/devella/2a1aca7fe5d6f47247b5e0185e2bb070b3aa6954/assets/images/logos/devella-readme-wordmark-reversed@2x.png">
    <img src="assets/images/logos/devella-readme-wordmark-positive@2x.png" alt="Devella" height="48" align="middle">
  </picture>
</h1>
<!-- markdownlint-enable MD033 MD041 -->

An interactive JavaScript CLI for creating a local WordPress development site with DDEV. WordPress core lives in its own directory, while themes, plugins, and uploads stay in the project's `wp-content` directory.

## Requirements

- Node.js 24.15 or later. `devella install` checks the version before asking any questions.
- [DDEV](https://ddev.com/) 1.24 or later and a running Docker provider, such as OrbStack or Docker Desktop.
- [Composer](https://getcomposer.org/) and PHP 8.4 or later on your host. The installer checks the PHP version before it writes anything.
- [Git](https://git-scm.com/) 2.0 or later when you ask the installer to initialize a repository.

## Quick start

Run the CLI from the directory where you want the project installed:

```sh
npm exec --package=devella -- devella install
```

Alternatively, install the package globally and run `devella install`.

To use this checkout before publishing, install its dependencies with `npm ci`, then run its executable from your project's directory:

```sh
node /absolute/path/to/devella/bin/devella.js install
```

The CLI checks that a Docker provider is running before showing setup questions. If it is unavailable, start the provider and press Enter to retry, or type `exit` to quit. The wizard collects DDEV, WordPress, theme, plugin, and documentation settings. Type `run` at the final confirmation to check requirements and begin installation. Type `exit` at either exit prompt to cancel without changing the project.

## Supported setup

- Configure and start DDEV with a WordPress site.
- Install WordPress core through Composer, outside `wp-content`.
- Configure debugging, environment and development modes, the site title and tagline, and optional post-name permalinks.
- Optionally remove default content from a newly installed site and create a static homepage.
- Optionally install an official default theme and All-in-One WP Migration.
- Optionally create custom theme and plugin directories, `wp-content/docs/TODO.md`, and Spatie Ray connection files.
- Add starter files to a new or empty custom theme or plugin directory. Starters declare `Requires PHP: 8.4`, and new DDEV projects use PHP 8.4.
- Activate the custom theme and plugin on a fresh install, whether Devella wrote their starter files or the directory already held files, such as a clone of the site's repository.
- Optionally initialize a Git repository at the project root, with a `.gitignore` that ignores WordPress core, Composer's `vendor`, uploads, logs, third-party themes and plugins, and Ray's `ray.php`, which holds your local project path, while tracking the custom theme and plugin and `devella-config.json`.

Development toolsets and VS Code files are deferred. The wizard does not offer inactive features. Their existing saved configuration keys are retained when continuing with an existing config, but do not trigger installation work.

## Saved settings and reruns

Settings are saved to `devella-config.json` after you confirm `run` and before preflight checks. If a requirement such as Docker is unavailable, rerun the wizard and continue with the saved answers. `devella-config.json` is meant to be committed, so the administrator username, password, and email are never saved and are requested again on each run; credentials are applied only when installing a new site.

When a saved configuration exists, choose to continue with it or start from scratch. Continuing validates known values and prompts for missing or invalid answers. Starting from scratch saves a numbered `.bak` copy when installation begins.

Reruns skip WordPress core installation and destructive content cleanup on existing sites. They preserve an existing active theme and static front page, reuse a homepage left by a partial run, and avoid duplicate generated hooks and upload directory entries. Supported settings such as the title, tagline, debugging, and requested plugin activation are still applied.

Existing generated files are preserved. Incompatible core paths, custom bootstrap files, invalid configuration, and DDEV names registered to other directories stop installation with an explanation. External operations are not automatically rolled back after a failure.

## Commands and development

```sh
devella --help
devella --version
devella install --no-header --no-clear
```

From this checkout:

```sh
npm ci
npm test
npm run lint:scripts
npm run lint:docs
npm run check
npm run test:package
npm run test:install
npm run test:vm
```

Unit tests use temporary projects and simulated external commands, so they do not require Docker. The package check packs and installs the CLI in a temporary consumer project; it may access the npm registry for runtime dependencies. CI runs these checks on Node 24.15.0 and the latest Node release.

`npm run test:install` runs a full `devella install` with Docker, DDEV, and WordPress in a throwaway directory under a randomly named DDEV project, then deletes both, even when the install fails. `npm run test:vm` runs the checks that install packages in fresh macOS and Ubuntu [Tart](https://tart.run/) VMs and deletes them afterwards: the unit tests on Node 24.15.0 and the package check in both, and the full install in the Ubuntu VM. `npm run test:vm -- --configra <path>`, with Configra's checkout or a packed Configra tarball, also tests the tooling stage against that Configra.

See the [CLI reference](docs/references/generated/cli.md), [refactor changes](docs/references/generated/changes.md), [architecture](docs/references/generated/architecture.md), the [v3 release plan](docs/plans/generated/v3-release-plan.md), and the completed [CLI restructure](docs/plans/archive/cli-restructure.md) and [Configra integration](docs/plans/archive/configra-integration-plan.md) plans. Historical shell scripts and early CLI design notes are kept in [the archive](docs/archive/README.md).

Report issues in the [GitHub repository](https://github.com/CassidyDC/devella/issues).

## License

Devella is available under the [MIT License](LICENSE).
