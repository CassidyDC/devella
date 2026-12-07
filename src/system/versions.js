/**
 * Version Requirements
 * @file Minimum tool versions and the version comparisons that enforce them.
 */

/**
 * Minimum versions of the tools Configra needs, matching Configra's current requirements.
 * Read them from `configra --version --json` once Configra reports them.
 */
export const minimumVersions = Object.freeze({
  node: "24.15.0",
  npm: "11.0.0",
  php: "7.4.0",
  composer: "2.7.0",
  git: "2.0.0",
});

/** DDEV 1.24.0 is the first release with full PHP 8.4 support, which new projects use. */
export const minimumDdevVersion = "1.24.0";

/**
 * The PHP that Composer runs with on the host. The `composer.json` Devella creates requires it, and the
 * starters target it. It is above Configra's own PHP minimum, so it covers that too.
 */
export const minimumHostPhpVersion = "8.4.0";

/**
 * Read the first `major.minor[.patch]` version from text such as a `--version` output.
 *
 * @param {string} text Text containing a version number.
 * @returns {number[]|null} Major, minor, and patch numbers, or null when no version is found.
 */
export function parseVersion(text) {
  const match = String(text).match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : null;
}

/**
 * Compare two versions by their numeric components.
 *
 * @param {string} left Version text on the left side.
 * @param {string} right Version text on the right side.
 * @returns {number} Negative, zero, or positive as left is older, equal, or newer.
 * @throws {Error} If either side has no version number.
 */
export function compareVersions(left, right) {
  const [a, b] = [parseVersion(left), parseVersion(right)];
  if (!a || !b) throw new Error(`Cannot compare versions ${left} and ${right}.`);
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

/**
 * Check that a tool's reported version meets a minimum.
 *
 * @param {string} text Version text reported by the tool.
 * @param {string} minimum Minimum accepted version.
 * @returns {boolean} Whether a version was found and meets the minimum.
 */
export function meetsMinimum(text, minimum) {
  return parseVersion(text) !== null && compareVersions(text, minimum) >= 0;
}

/**
 * Stop before any question is asked when the running Node.js is older than Devella supports.
 *
 * @param {string} [version=process.versions.node] Running Node.js version.
 * @returns {void}
 * @throws {Error} If the version is older than the minimum.
 */
export function assertNodeVersion(version = process.versions.node) {
  if (!meetsMinimum(version, minimumVersions.node)) {
    throw new Error(
      `Devella requires Node.js ${minimumVersions.node} or later, but this is Node.js ${version}. Upgrade Node.js, then rerun the installer.`,
    );
  }
}
