/**
 * VM Test Runner
 * @file Run the tests that install packages in fresh macOS and Ubuntu Tart VMs, then delete the VMs.
 *
 * These tests install npm and Composer packages and run their code, so they never run on the development Mac
 * itself. The script clones each base image under a name that starts with `devella-test-`, copies the working
 * tree into the clone through a read-only share, installs Node.js, PHP, Composer, and Git, runs the unit tests
 * and `npm run test:package`, and deletes the clone by its exact name. The Ubuntu VM also gets Docker and DDEV
 * and runs `npm run test:install`, once normally and once with a forced failure, with a browser stub that
 * records the dashboard URL. The script never starts, changes, or deletes a VM it didn't create.
 *
 * Usage: `npm run test:vm` for both VMs, one after the other, or `npm run test:vm -- macos` or `-- ubuntu` for one.
 * Each VM's output is also written to `.cache/test-vm/<os>.log`.
 *
 * `--configra <path>` adds Configra, which isn't a dependency yet. A directory is Configra's checkout: the script
 * only reads it, archiving the committed files at its `HEAD`, or at the commit `--configra-commit <commit>` names,
 * and each guest builds and packs them. A file is a packed Configra tarball, which each guest installs unchanged.
 * Either way the guest installs the tarball beside the packed Devella in a consumer project, and
 * `DEVELLA_TEST_CONSUMER` names that project for the tests.
 *
 * With Configra, each guest also checks that Devella finds it and reads its version document, and runs the
 * contract test, `scripts/test-contract.js`, which sets up real sites through Devella's tooling stage. The Ubuntu
 * VM also runs `scripts/test-install.js` with the tooling stage, once for each scope and again past a failed
 * Composer or npm install.
 *
 * `--keep-configra-tarball <file>` saves the tarball a guest built from a checkout. `--only <tasks>` narrows a
 * run to some of its tasks, separated by commas: `unit`, `configra`, `contract`, `install`, and `capture`.
 * `--cases <names>` narrows the contract test to some of its cases.
 *
 * The `capture` task runs only as `--only capture`, with a checkout, in the Ubuntu VM. It runs
 * `scripts/capture-fixtures.js` and replaces the files under `tests/fixtures/configra/` with the documents that
 * script recorded, for the commit. Any other run with a checkout stops when the fixtures came from another commit.
 */

import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Node's test runner matches files named test-*.js, so refuse to run as a unit test.
if (process.env.NODE_TEST_CONTEXT) {
  console.error("This script installs packages and isn't a unit test. Run it through npm.");
  process.exit(1);
}

const root = fileURLToPath(new URL("../", import.meta.url));
const nodeVersion = "24.15.0";
const shareName = "devella";

/** What a guest can run, in this order. `--only` narrows a run to some of them. */
const taskNames = ["unit", "configra", "contract", "install", "capture"];

/** The tasks that need Configra, which a run without `--configra` leaves out. */
const configraTasks = ["configra", "contract", "capture"];

/** The tasks that run only when `--only` names them, each alone. A capture rewrites the fixtures other tasks test with. */
const optionalTasks = ["capture"];

/** Where the fixtures the `capture` task records are committed. */
const fixturesDirectory = path.join(root, "tests", "fixtures", "configra");

/** Where the guest's capture leaves its bundle, so the host can read it out. */
const guestBundle = '"$HOME/capture/bundle.json"';

/** The commands every guest runs once Node.js, PHP, Composer, and Git are installed. */
const prepareTree = [
  'rm -rf "$HOME/devella" && mkdir -p "$HOME/devella"',
  'tar -xzf "$SHARE/tree.tgz" -C "$HOME/devella"',
  'cd "$HOME/devella"',
  'git config --global user.name "Devella Test" && git config --global user.email "devella-test@example.test"',
  "git config --global init.defaultBranch main",
  "node --version && npm --version && php --version | head -1 && composer --version && git --version",
  "npm ci --no-audit --no-fund",
];

/** The `unit` task: the unit tests and the packed-package check. */
const unitTests = ["npm test", "npm run test:package"];

/** Where a guest leaves the Configra tarball it installs, so the host can read it out. */
const guestTarball = '"$HOME/configra.tgz"';

/** How a guest gets its Configra tarball, by the form Configra was given in. */
const configraTarball = {
  // Configra has no `prepack` script, so build before packing, in the guest, from the committed files.
  checkout: [
    'rm -rf "$HOME/configra" && mkdir -p "$HOME/configra/pack"',
    'tar -xzf "$SHARE/configra-source.tgz" -C "$HOME/configra"',
    '(cd "$HOME/configra" && npm ci --no-audit --no-fund && npm run build)',
    '(cd "$HOME/configra" && npm pack --silent --pack-destination "$HOME/configra/pack")',
    `cp "$HOME"/configra/pack/*.tgz ${guestTarball}`,
  ],
  tarball: [`cp "$SHARE/configra.tgz" ${guestTarball}`],
};

/** Install the packed Devella and the Configra tarball side by side, the way a user's project will hold them. */
const consumerProject = [
  'rm -rf "$HOME/consumer" && mkdir -p "$HOME/consumer/pack"',
  'npm pack --silent --ignore-scripts --pack-destination "$HOME/consumer/pack"',
  `printf '%s\\n' '{ "name": "devella-configra-consumer", "private": true }' > "$HOME/consumer/package.json"`,
  `(cd "$HOME/consumer" && npm install --no-audit --no-fund "$HOME"/consumer/pack/*.tgz ${guestTarball})`,
  'export DEVELLA_TEST_CONSUMER="$HOME/consumer"',
];

/** The `configra` task's check, run in the consumer project: find Configra from Devella and ask for its version. */
const versionCheck = `
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const consumer = createRequire(path.resolve("package.json"));
const devella = createRequire(consumer.resolve("devella/package.json"));
const manifestPath = devella.resolve("@cassidydc/configra/package.json");
const manifest = devella(manifestPath);
const bin = typeof manifest.bin === "string" ? manifest.bin : Object.values(manifest.bin)[0];
const entry = path.resolve(path.dirname(manifestPath), bin);
const output = execFileSync(process.execPath, [entry, "--version", "--json"], { encoding: "utf8" });
const document = JSON.parse(output);

if (document.version !== 1 || document.configra !== manifest.version) {
  throw new Error("Unexpected version document: " + output);
}

console.log("Configra " + manifest.version + " answers from the consumer project: " + output.trim());
`;

/**
 * Quote text for a POSIX shell so that it passes through unchanged.
 *
 * @param {string} text Text to pass as one argument.
 * @returns {string} Single-quoted shell word.
 */
const shellQuote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/** Full installs, which need Docker, so they run only in the Ubuntu VM. */
const fullInstall = [
  "docker --version && ddev --version",
  'mkdir -p "$HOME/bin"',
  // The stub stands in for a browser: it records the URL that `ddev launch` opens.
  `printf '%s\\n' '#!/bin/sh' 'printf "%s\\\\n" "$1" >> "$DEVELLA_TEST_BROWSER_LOG"' > "$HOME/bin/xdg-open"`,
  'chmod +x "$HOME/bin/xdg-open"',
  'export PATH="$HOME/bin:$PATH" BROWSER="$HOME/bin/xdg-open" DEVELLA_TEST_BROWSER_LOG="$HOME/browser.log"',
  "npm run test:install",
  'rm -f "$DEVELLA_TEST_BROWSER_LOG"',
  "npm run test:install -- --force-failure",
];

/** The options of each full install with the tooling stage, for a guest that has Configra. */
const toolingInstallOptions = [
  "--scope site",
  "--scope standalone",
  "--scope child-local",
  "--scope site --fail composer",
  "--scope site --fail npm",
  "--scope standalone --fail composer",
  "--scope child-local --fail composer",
];

/** The full installs with the tooling stage. Each one runs, and the failed ones are listed at the end. */
const toolingInstalls = [
  'failures=""',
  ...toolingInstallOptions.flatMap((options) => [
    `echo "Full install ${options}"`,
    `node scripts/test-install.js ${options} || failures="$failures [${options}]"`,
  ]),
  '[ -z "$failures" ] || { echo "Failed full installs:$failures"; exit 1; }',
];

const targets = [
  {
    os: "macos",
    image: "ghcr.io/cirruslabs/macos-tahoe-base:latest",
    memory: 6144,
    cpu: 4,
    share: `/Volumes/My Shared Files/${shareName}`,
    provision: [
      'eval "$(/opt/homebrew/bin/brew shellenv)"',
      "export NONINTERACTIVE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_NO_ENV_HINTS=1",
      "brew install php composer git",
      `curl -fsSL https://nodejs.org/dist/v${nodeVersion}/node-v${nodeVersion}-darwin-arm64.tar.gz | tar -xz -C "$HOME"`,
      `export PATH="$HOME/node-v${nodeVersion}-darwin-arm64/bin:$PATH"`,
    ],
  },
  {
    os: "ubuntu",
    image: "ghcr.io/cirruslabs/ubuntu:24.04",
    memory: 8192,
    cpu: 4,
    share: `/mnt/shared/${shareName}`,
    // The fixtures are captured once, here, because the documents don't differ by operating system.
    capture: true,
    provision: [
      "export DEBIAN_FRONTEND=noninteractive",
      // Ubuntu's automatic updates start at a random time after boot. They, and the service restarts after an
      // install, can restart the guest agent, which ends the `tart exec` connection the tests run through.
      "export NEEDRESTART_SUSPEND=1",
      "sudo systemctl mask --now apt-daily.timer apt-daily-upgrade.timer apt-daily.service apt-daily-upgrade.service",
      "sudo systemctl mask --now unattended-upgrades.service",
      "sudo mkdir -p /mnt/shared",
      "mountpoint -q /mnt/shared || sudo mount -t virtiofs com.apple.virtio-fs.automount /mnt/shared",
      "sudo -E apt-get update -qq",
      "sudo -E apt-get install -y -qq software-properties-common curl ca-certificates gnupg git unzip xz-utils",
      // Ubuntu's own packages stop at PHP 8.3, so install the latest release from the ondrej/php source.
      "sudo -E add-apt-repository -y ppa:ondrej/php",
      "sudo -E apt-get update -qq",
      "PHP=$(apt-cache search --names-only '^php[0-9]+\\.[0-9]+-cli$' | cut -d' ' -f1 | sed 's/-cli$//' | sort -V | tail -1)",
      'sudo -E apt-get install -y -qq "$PHP-cli" "$PHP-mbstring" "$PHP-xml" "$PHP-zip" "$PHP-curl"',
      "curl -fsSL https://getcomposer.org/installer -o /tmp/composer-setup.php",
      "sudo php /tmp/composer-setup.php --quiet --install-dir=/usr/local/bin --filename=composer",
      `curl -fsSL https://nodejs.org/dist/v${nodeVersion}/node-v${nodeVersion}-linux-arm64.tar.xz | tar -xJ -C "$HOME"`,
      `export PATH="$HOME/node-v${nodeVersion}-linux-arm64/bin:$PATH"`,
    ],
    // Docker from its convenience script, and DDEV from its apt source, for the `install` task.
    docker: [
      "curl -fsSL https://get.docker.com | sudo -E sh",
      "sudo chmod 666 /var/run/docker.sock",
      "sudo install -m 0755 -d /etc/apt/keyrings",
      "curl -fsSL https://pkg.ddev.com/apt/gpg.key | gpg --dearmor | sudo tee /etc/apt/keyrings/ddev.gpg > /dev/null",
      'echo "deb [signed-by=/etc/apt/keyrings/ddev.gpg] https://pkg.ddev.com/apt/ * *" | sudo tee /etc/apt/sources.list.d/ddev.list > /dev/null',
      "sudo -E apt-get update -qq",
      "sudo -E apt-get install -y -qq ddev",
      "ddev config global --instrumentation-opt-in=false",
    ],
  },
];

/**
 * Wrap one task's commands so that its failure is recorded and the tasks after it still run.
 * The subshell stands alone, because Bash ignores `set -e` inside one that is part of an `&&` or `||` list.
 *
 * @param {string} name Task name for the guest's log.
 * @param {string[]} lines The task's commands.
 * @returns {string[]} Bash lines.
 */
const guestTask = (name, lines) => [
  `echo "Task ${name}"`,
  "set +e",
  `(\nset -e\n${lines.join("\n")}\n)`,
  `[ $? -eq 0 ] || { failed="$failed ${name}"; echo "Task ${name} failed"; }`,
  "set -e",
];

/**
 * Build the script one guest runs: provisioning, the working tree, Configra when it's given, and the tasks.
 *
 * @param {object} target Provisioning for one guest.
 * @param {{tasks: string[], configra: {form: "checkout"|"tarball"}|null, cases: string[]}} run Tasks this run includes, how Configra was given, or null without it, and the contract test's cases.
 * @returns {string} Bash script.
 */
function guestScript(target, { tasks, configra, cases }) {
  const fullInstalls = tasks.includes("install") && target.docker !== undefined;

  /**
   * Include a task's commands when the run selects it and this guest can run it.
   *
   * @param {string} name Task name.
   * @param {boolean} applies Whether this guest can run the task.
   * @param {string[]} lines The task's commands.
   * @returns {string[]} Bash lines, or none.
   */
  const task = (name, applies, lines) => (tasks.includes(name) && applies ? guestTask(name, lines) : []);

  return [
    "set -euo pipefail",
    `export SHARE=${JSON.stringify(target.share)}`,
    ...target.provision,
    ...(fullInstalls ? target.docker : []),
    ...prepareTree,
    ...(configra ? [...configraTarball[configra.form], ...consumerProject] : []),
    'failed=""',
    ...task("unit", true, unitTests),
    ...task("configra", !!configra, [
      `(cd "$HOME/consumer" && node --input-type=module -e ${shellQuote(versionCheck)})`,
    ]),
    ...task("contract", !!configra, [["node", "scripts/test-contract.js", ...cases.map(shellQuote)].join(" ")]),
    ...task("capture", !!configra && !!target.capture, ["node scripts/capture-fixtures.js"]),
    ...task("install", fullInstalls, [...fullInstall, ...(configra ? toolingInstalls : [])]),
    'if [ -n "$failed" ]; then echo "Failed tasks:$failed"; exit 1; fi',
  ].join("\n");
}

/**
 * Read the script's arguments.
 *
 * @param {string[]} argv Arguments after the script name.
 * @returns {{targets: string[], configra: string|null, commit: string|null, keepTarball: string|null, tasks: string[], cases: string[]}} VMs to run, Configra's path, the commit to archive from its checkout, where to save a built tarball, the tasks to run, and the contract test's cases.
 * @throws {Error} If an argument is unknown or lacks its value, or a task needs Configra and none is given.
 */
function parseArguments(argv) {
  const options = { targets: [], configra: null, commit: null, keepTarball: null, tasks: null, cases: [] };

  const valued = {
    "--configra": "configra",
    "--configra-commit": "commit",
    "--keep-configra-tarball": "keepTarball",
    "--only": "tasks",
    "--cases": "cases",
  };

  for (let index = 0; index < argv.length; index++) {
    const [flag, inline] = argv[index].split(/=(.*)/s);

    if (targets.some((target) => target.os === flag)) {
      options.targets.push(flag);
      continue;
    }

    if (!Object.hasOwn(valued, flag)) throw new Error(`Unknown argument ${argv[index]}.`);

    const value = inline ?? argv[++index];

    if (!value) throw new Error(`${flag} needs a value.`);

    options[valued[flag]] = ["--only", "--cases"].includes(flag) ? value.split(",") : value;
  }

  const unknown = (options.tasks ?? []).filter((task) => !taskNames.includes(task));

  if (unknown.length) throw new Error(`Unknown task ${unknown.join(", ")}. Use ${taskNames.join(", ")}.`);

  if (options.commit && !options.configra) throw new Error("--configra-commit needs --configra.");

  if (options.keepTarball && !options.configra) throw new Error("--keep-configra-tarball needs --configra.");

  const needsConfigra = (options.tasks ?? []).filter((task) => configraTasks.includes(task));

  if (needsConfigra.length && !options.configra) {
    throw new Error(`The ${needsConfigra.join(" and ")} task needs --configra.`);
  }

  const alone = (options.tasks ?? []).filter((task) => optionalTasks.includes(task));

  // The other tasks would test the fixtures from before the capture.
  if (alone.length && options.tasks.length > 1) throw new Error(`The ${alone[0]} task needs a run of its own.`);

  // Without --only, a run includes every task it can: the ones that need Configra only when it's given.
  options.tasks ??= taskNames.filter(
    (task) => !optionalTasks.includes(task) && (options.configra || !configraTasks.includes(task)),
  );

  return options;
}

/**
 * Put Configra in the share for the guests, from its checkout or from a packed tarball.
 * A checkout is only read: the files of one commit are archived, and nothing is built or changed there. The commit
 * is resolved to its full ID once, so the archive and the recorded ID agree even when the checkout's `HEAD` moves.
 *
 * @param {string} input Path of Configra's checkout or of a packed tarball.
 * @param {string} share Host directory shared with the guests.
 * @param {string|null} revision Commit to archive from a checkout, or null for its `HEAD`.
 * @returns {{form: "checkout"|"tarball", commit?: string, description: string}} The form, a checkout's full commit ID, and a line that identifies what is tested.
 * @throws {Error} If the path is missing, the commit is unknown or given with a tarball, or Git or tar fails.
 */
function prepareConfigra(input, share, revision) {
  const source = path.resolve(input);

  if (!existsSync(source)) throw new Error(`Configra wasn't found at ${source}.`);

  if (statSync(source).isDirectory()) {
    const name = `${revision ?? "HEAD"}^{commit}`;
    const resolved = spawnSync("git", ["-C", source, "rev-parse", "--verify", "--end-of-options", name], {
      encoding: "utf8",
    });

    if (resolved.status !== 0) {
      throw new Error(`${source} has no commit ${revision ?? "HEAD"}: ${resolved.stderr.trim()}`);
    }

    const commit = resolved.stdout.trim();
    const archive = path.join(share, "configra-source.tgz");
    const archived = spawnSync("git", ["-C", source, "archive", "--format=tar.gz", "-o", archive, commit], {
      encoding: "utf8",
    });

    if (archived.status !== 0) throw new Error(`git archive failed: ${archived.stderr}`);

    return { form: "checkout", commit, description: `Configra at commit ${commit}` };
  }

  if (revision)
    throw new Error("--configra-commit needs Configra's checkout, because a tarball doesn't carry its commit.");

  const manifest = spawnSync("tar", ["-xzOf", source, "package/package.json"], { encoding: "utf8" });

  if (manifest.status !== 0) throw new Error(`${source} isn't a packed npm tarball: ${manifest.stderr}`);

  const { name, version } = JSON.parse(manifest.stdout);
  const digest = createHash("sha256").update(readFileSync(source)).digest("hex");

  copyFileSync(source, path.join(share, "configra.tgz"));

  // A tarball doesn't carry its commit, so its version and digest identify what was tested.
  return { form: "tarball", description: `${name} ${version} from ${source}, SHA-256 ${digest}` };
}

/**
 * Run Tart and return its result without throwing.
 *
 * @param {...string} args Arguments for Tart.
 * @returns {{status: number|null, stdout: string, stderr: string}} Exit status and output.
 */
function tart(...args) {
  const result = spawnSync("tart", args, { encoding: "utf8" });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

/**
 * Read a file out of a guest. The share is read-only, so the guest prints the file as base64.
 *
 * @param {string} name Clone name.
 * @param {string} file Guest path as a shell word, which may use `$HOME`.
 * @returns {Buffer} File contents.
 * @throws {Error} If the guest can't read the file.
 */
function readGuestFile(name, file) {
  const result = spawnSync("tart", ["exec", name, "bash", "-lc", `base64 < ${file}`], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  });

  if (result.status !== 0) throw new Error(`Couldn't read ${file} from ${name}: ${result.stderr}`);

  return Buffer.from(result.stdout, "base64");
}

/**
 * Replace the committed fixtures with the documents a guest captured.
 * The bundle is parsed as JSON and each name is checked, so nothing else a guest printed can reach the checkout.
 *
 * @param {string} text The bundle the capture script wrote, as JSON text.
 * @param {string} commit Configra commit the documents came from.
 * @returns {number} How many documents were written.
 * @throws {Error} If the bundle isn't JSON or names a file outside the fixtures directory.
 */
function writeFixtures(text, commit) {
  const { configra, commands, files } = JSON.parse(text);
  const names = Object.keys(files);
  const invalid = names.filter((name) => !/^(?:schemas\/)?[a-z0-9][a-z0-9.-]*\.json$/.test(name));

  if (invalid.length) throw new Error(`The capture named unexpected files: ${invalid.join(", ")}.`);

  // Replace the last capture as a whole, so a document the script no longer records doesn't stay behind.
  rmSync(fixturesDirectory, { recursive: true, force: true });

  for (const name of names) {
    const file = path.join(fixturesDirectory, name);

    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(files[name], null, 2)}\n`);
  }

  const source = { commit, configra, commands };

  writeFileSync(path.join(fixturesDirectory, "source.json"), `${JSON.stringify(source, null, 2)}\n`);

  return names.length;
}

/**
 * Check that the committed fixtures came from the Configra commit a run tests.
 * Without captured fixtures there is nothing to compare.
 *
 * @param {string} commit Full ID of the Configra commit the run archived.
 * @returns {void}
 * @throws {Error} If the fixtures came from another commit.
 */
function assertFixtureCommit(commit) {
  const source = path.join(fixturesDirectory, "source.json");

  if (!existsSync(source)) return;

  const captured = JSON.parse(readFileSync(source, "utf8")).commit;

  if (captured !== commit) {
    throw new Error(
      `The fixtures came from Configra's commit ${captured}, and this run tests ${commit}. Capture them again with --only capture, or pass --configra-commit ${captured}.`,
    );
  }
}

/**
 * Check whether a guest holds a file.
 *
 * @param {string} name Clone name.
 * @param {string} file Guest path as a shell word, which may use `$HOME`.
 * @returns {boolean} Whether the file exists.
 */
function guestHasFile(name, file) {
  return tart("exec", name, "bash", "-lc", `test -f ${file}`).status === 0;
}

/**
 * Count the macOS VMs running now, whoever created them.
 *
 * @returns {number} Running macOS guests.
 */
function runningMacGuests() {
  const listing = JSON.parse(tart("list", "--format", "json").stdout || "[]");

  return listing
    .filter((vm) => vm.Running === true || vm.State === "running")
    .filter((vm) => JSON.parse(tart("get", vm.Name, "--format", "json").stdout || "{}").OS === "darwin").length;
}

/**
 * Pack the working tree, tracked files and untracked files Git doesn't ignore, into a tarball.
 *
 * @param {string} directory Directory that receives `tree.tgz`.
 * @returns {void}
 * @throws {Error} If Git or tar fails.
 */
function packWorkingTree(directory) {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
  });

  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);

  // Tracked files deleted in the working tree are left out, as they would be from a commit.
  const files = listed.stdout.split("\0").filter((file) => file !== "" && existsSync(path.join(root, file)));
  const list = path.join(directory, "files.txt");

  writeFileSync(list, `${files.join("\0")}\0`);

  const packed = spawnSync("tar", ["-czf", path.join(directory, "tree.tgz"), "--null", "-T", list], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });

  if (packed.status !== 0) throw new Error(`tar failed: ${packed.stderr}`);
}

/** Clones this run created, which are the only VMs it may stop or delete. */
const created = new Set();

/** The `tart run` processes this run started, by clone name. */
const running = new Map();

/** Whether a tarball that a guest built has been saved, which one guest per run does. */
let tarballKept = false;

/**
 * Stop and delete one clone this run created, by its exact name.
 *
 * @param {string} name Clone name.
 * @returns {void}
 */
function removeClone(name) {
  if (!created.has(name)) return;

  tart("stop", name, "--timeout", "30");
  running.get(name)?.kill();
  running.delete(name);
  tart("delete", name);
  created.delete(name);
}

/**
 * Wait until the guest agent answers, so `tart exec` can run commands.
 *
 * @param {string} name Clone name.
 * @returns {Promise<void>} Resolves once the agent answers.
 * @throws {Error} If the agent doesn't answer within five minutes.
 */
async function waitForAgent(name) {
  const deadline = Date.now() + 300_000;

  while (Date.now() < deadline) {
    if (tart("exec", name, "true").status === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }

  throw new Error(`${name} didn't start its guest agent within 5 minutes.`);
}

/**
 * Run a shell script in the guest, prefixing each output line and copying it to the log.
 *
 * @param {string} name Clone name.
 * @param {string} os Label for output lines.
 * @param {string} script Bash script to run.
 * @param {NodeJS.WritableStream} log Log file stream.
 * @returns {Promise<number>} The script's exit code.
 */
function execScript(name, os, script, log) {
  return new Promise((resolve) => {
    const child = spawn("tart", ["exec", name, "bash", "-lc", script], { stdio: ["ignore", "pipe", "pipe"] });
    let pending = "";

    /**
     * Copy output to the log and print each complete line with the VM label.
     *
     * @param {Buffer} chunk Output from the guest.
     * @returns {void}
     */
    const forward = (chunk) => {
      log.write(chunk);
      pending += chunk.toString("utf8");
      const lines = pending.split("\n");

      pending = lines.pop() ?? "";
      for (const line of lines) process.stdout.write(`[${os}] ${line}\n`);
    };

    child.stdout.on("data", forward);
    child.stderr.on("data", forward);

    child.on("close", (code) => {
      if (pending !== "") process.stdout.write(`[${os}] ${pending}\n`);
      resolve(code ?? 1);
    });
  });
}

/**
 * Create a clone, run the tests in it, and delete it.
 *
 * @param {object} target Image, resources, and provisioning for one guest.
 * @param {string} share Host directory shared read-only with the guest.
 * @param {string} logDirectory Directory for the guest's log file.
 * @param {{tasks: string[], configra: object|null, keepTarball: string|null, cases: string[]}} run Tasks, Configra's form, where to save a tarball the guest built, and the contract test's cases.
 * @returns {Promise<boolean>} Whether the tests passed.
 */
async function runTarget(target, share, logDirectory, run) {
  const name = `devella-test-${randomBytes(4).toString("hex")}-${target.os}`;
  const log = createWriteStream(path.join(logDirectory, `${target.os}.log`));

  try {
    console.log(`[${target.os}] Cloning ${target.image} as ${name}`);
    const cloned = tart("clone", target.image, name);

    if (cloned.status !== 0) {
      console.error(`[${target.os}] tart clone failed: ${cloned.stderr}`);
      return false;
    }

    created.add(name);
    tart("set", name, "--memory", String(target.memory), "--cpu", String(target.cpu));
    const vm = spawn("tart", ["run", name, "--no-graphics", `--dir=${shareName}:${share}:ro`], { stdio: "ignore" });

    running.set(name, vm);
    await waitForAgent(name);

    const code = await execScript(name, target.os, guestScript(target, run), log);

    console.log(`[${target.os}] ${code === 0 ? "Passed" : `Failed with exit code ${code}`}`);

    // A tarball or a capture is read out even when another task failed, because neither depends on it.
    if (run.keepTarball && run.configra?.form === "checkout" && !tarballKept && guestHasFile(name, guestTarball)) {
      mkdirSync(path.dirname(run.keepTarball), { recursive: true });
      writeFileSync(run.keepTarball, readGuestFile(name, guestTarball));
      tarballKept = true;
      console.log(`[${target.os}] Saved the Configra tarball built in the guest to ${run.keepTarball}`);
    }

    if (run.tasks.includes("capture") && target.capture && guestHasFile(name, guestBundle)) {
      const count = writeFixtures(readGuestFile(name, guestBundle).toString("utf8"), run.configra.commit);

      console.log(`[${target.os}] Wrote ${count} captured documents to ${fixturesDirectory}`);
    }

    return code === 0;
  } catch (error) {
    console.error(`[${target.os}] ${error.message}`);
    return false;
  } finally {
    log.end();
    removeClone(name);
    console.log(`[${target.os}] Deleted ${name}`);
  }
}

/**
 * Delete every clone this run created and exit, when the run is interrupted.
 *
 * @returns {void}
 */
function interrupt() {
  for (const name of [...created]) removeClone(name);
  process.exit(130);
}

process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);

let options;

try {
  options = parseArguments(process.argv.slice(2));
} catch (error) {
  console.error(`${error.message} Use macos, ubuntu, or neither for both, with --configra <path> to add Configra.`);
  process.exit(1);
}

const selected = targets.filter((target) => options.targets.length === 0 || options.targets.includes(target.os));

if (spawnSync("tart", ["--version"]).status !== 0) {
  console.error("Tart isn't installed. Install it with `brew install cirruslabs/cli/tart`.");
  process.exit(1);
}

// Apple's virtualization framework runs at most two macOS guests at once.
if (selected.some((target) => target.os === "macos") && runningMacGuests() >= 2) {
  console.error("Two macOS VMs are already running, which is the most macOS allows. Stop one and try again.");
  process.exit(1);
}

const share = mkdtempSync(path.join(tmpdir(), "devella-vm-"));
const logDirectory = path.join(root, ".cache", "test-vm");

mkdirSync(logDirectory, { recursive: true });

try {
  packWorkingTree(share);
  const configra = options.configra ? prepareConfigra(options.configra, share, options.commit) : null;

  if (options.tasks.includes("capture") && configra.form !== "checkout") {
    throw new Error("The capture task needs Configra's checkout, because a tarball doesn't carry its commit.");
  }

  if (options.tasks.includes("capture") && !selected.some((target) => target.capture)) {
    throw new Error("The capture task runs in the Ubuntu VM, which this run leaves out.");
  }

  if (configra?.form === "checkout" && !options.tasks.includes("capture")) assertFixtureCommit(configra.commit);

  const keepTarball = options.keepTarball ? path.resolve(options.keepTarball) : null;
  const results = [];

  if (configra) console.log(`Testing with ${configra.description}`);

  // One VM at a time: a macOS guest, an Ubuntu guest running Docker, and other projects' VMs together can
  // exceed the memory of the development Mac.
  for (const target of selected) {
    results.push(
      await runTarget(target, share, logDirectory, {
        tasks: options.tasks,
        configra,
        keepTarball,
        cases: options.cases,
      }),
    );
  }

  console.log(selected.map((target, index) => `${target.os}: ${results[index] ? "passed" : "failed"}`).join("\n"));
  process.exitCode = results.every(Boolean) ? 0 : 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  rmSync(share, { recursive: true, force: true });
}
