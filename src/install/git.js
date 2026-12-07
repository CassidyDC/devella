/**
 * Git Setup
 * @file Find Git repository roots without a `git` binary.
 */

import path from "node:path";
import { lstat } from "node:fs/promises";

/**
 * Find the nearest Git root by looking for a `.git` entry in the directory and then in each parent.
 * This is the test Configra uses, and it needs no `git` binary, so the wizard can run it before preflight.
 *
 * @param {string} directory Directory to start from.
 * @returns {Promise<string|null>} Absolute path of the nearest directory holding `.git`, or null.
 */
export async function findGitRoot(directory) {
  let current = path.resolve(directory);

  while (true) {
    try {
      await lstat(path.join(current, ".git"));
      return current;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    }

    const parent = path.dirname(current);

    if (parent === current) return null;

    current = parent;
  }
}
