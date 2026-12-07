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
 */

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

/** The commands every guest runs once Node.js, PHP, Composer, and Git are installed. */
const prepareTree = [
  'rm -rf "$HOME/devella" && mkdir -p "$HOME/devella"',
  'tar -xzf "$SHARE/tree.tgz" -C "$HOME/devella"',
  'cd "$HOME/devella"',
  'git config --global user.name "Devella Test" && git config --global user.email "devella-test@example.test"',
  "git config --global init.defaultBranch main",
  "node --version && npm --version && php --version | head -1 && composer --version && git --version",
  "npm ci --no-audit --no-fund",
  "export DEVELLA_EXPECT_PHP=1",
  "npm test",
  "npm run test:package",
];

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
    tests: prepareTree,
  },
  {
    os: "ubuntu",
    image: "ghcr.io/cirruslabs/ubuntu:24.04",
    memory: 8192,
    cpu: 4,
    share: `/mnt/shared/${shareName}`,
    provision: [
      "export DEBIAN_FRONTEND=noninteractive",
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
      // Docker from its convenience script, and DDEV from its apt source.
      "curl -fsSL https://get.docker.com | sudo -E sh",
      "sudo chmod 666 /var/run/docker.sock",
      "sudo install -m 0755 -d /etc/apt/keyrings",
      "curl -fsSL https://pkg.ddev.com/apt/gpg.key | gpg --dearmor | sudo tee /etc/apt/keyrings/ddev.gpg > /dev/null",
      'echo "deb [signed-by=/etc/apt/keyrings/ddev.gpg] https://pkg.ddev.com/apt/ * *" | sudo tee /etc/apt/sources.list.d/ddev.list > /dev/null',
      "sudo -E apt-get update -qq",
      "sudo -E apt-get install -y -qq ddev",
      "ddev config global --instrumentation-opt-in=false",
    ],
    tests: [...prepareTree, ...fullInstall],
  },
];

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
 * @param {object} target Image, resources, provisioning, and tests for one guest.
 * @param {string} share Host directory shared read-only with the guest.
 * @param {string} logDirectory Directory for the guest's log file.
 * @returns {Promise<boolean>} Whether the tests passed.
 */
async function runTarget(target, share, logDirectory) {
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

    const script = [
      "set -euo pipefail",
      `export SHARE=${JSON.stringify(target.share)}`,
      ...target.provision,
      ...target.tests,
    ].join("\n");

    const code = await execScript(name, target.os, script, log);

    console.log(`[${target.os}] ${code === 0 ? "Passed" : `Failed with exit code ${code}`}`);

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

const requested = process.argv.slice(2);
const selected = targets.filter((target) => requested.length === 0 || requested.includes(target.os));

if (selected.length === 0) {
  console.error(`Unknown target ${requested.join(", ")}. Use macos, ubuntu, or neither for both.`);
  process.exit(1);
}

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
  const results = [];

  // One VM at a time: a macOS guest, an Ubuntu guest running Docker, and other projects' VMs together can
  // exceed the memory of the development Mac.
  for (const target of selected) results.push(await runTarget(target, share, logDirectory));

  console.log(selected.map((target, index) => `${target.os}: ${results[index] ? "passed" : "failed"}`).join("\n"));
  process.exitCode = results.every(Boolean) ? 0 : 1;
} finally {
  rmSync(share, { recursive: true, force: true });
}
